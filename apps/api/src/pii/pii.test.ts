import { randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { buyerKyc, organizationDataKeys, platformAuditEvents } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { parse } from '@/platform/cli/context'
import { memoryIo } from '@/platform/cli/io'
import { piiCommand } from '@/platform/cli/pii'
import { runCommand } from '@/platform/cli/run'
import { withRollback } from '@/test/db'
import { createBuyer, createKyc, createOrganization, createSuperAdmin } from '@/test/factories'
import { throwingDb } from '@/test/throwing-db'
import { DecryptError, open, seal } from './crypto'
import { idHash, openIdNumber, sealIdNumber } from './id-numbers'
import { kekProblems, LOCAL_PII_KEKS, parseKeks } from './kek-format'
import { activeDataKey, keyring } from './keyring'
import { rewrapDataKeys, rotateDataKey } from './rotation'

// Encrypted personal IDs (decision 0041; Sales slice 2 plan §11 *Encryption*).

const NIN = { type: 'nin', country: null, number: '00012345678' } as const
const b64 = () => randomBytes(32).toString('base64')

describe('sealing ID numbers', () => {
  it('opens what it sealed', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ref = { organizationId: org.id, contactId: org.owner.id }
      const sealed = await sealIdNumber(tx, ref, NIN)
      expect(sealed.last4).toBe('5678')
      expect(sealed.hash).toHaveLength(32)
      expect(sealed.ciphertext.includes(Buffer.from(NIN.number))).toBe(false)
      expect(await openIdNumber(tx, ref, sealed)).toBe(NIN.number)
    }))

  it('binds a value to its organization, contact and field', () => {
    const key = randomBytes(32)
    const sealed = seal(key, Buffer.from('00012345678'), 'vento:pii:v1|org-a|contact-1|id_number')
    expect(open(key, sealed, 'vento:pii:v1|org-a|contact-1|id_number').toString()).toBe(
      '00012345678',
    )
    for (const aad of [
      'vento:pii:v1|org-a|contact-2|id_number',
      'vento:pii:v1|org-b|contact-1|id_number',
      'vento:pii:v1|org-a|contact-1|tin',
    ]) {
      expect(() => open(key, sealed, aad)).toThrow(DecryptError)
    }
  })

  it('uses a fresh IV each time', () => {
    const key = randomBytes(32)
    const a = seal(key, Buffer.from('00012345678'), 'x')
    const b = seal(key, Buffer.from('00012345678'), 'x')
    expect(a.equals(b)).toBe(false)
    expect(a.subarray(0, 12).equals(b.subarray(0, 12))).toBe(false)
  })

  it('hashes the same number alike within an organization and differently across them', () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx)
      const b = await createOrganization(tx)
      const once = await idHash(tx, a.id, NIN)
      expect((await idHash(tx, a.id, NIN)).equals(once)).toBe(true)
      expect((await idHash(tx, b.id, NIN)).equals(once)).toBe(false)
      // A passport's country is part of what it is.
      const ng = await idHash(tx, a.id, { type: 'passport', country: 'NG', number: 'B04774921' })
      const gb = await idHash(tx, a.id, { type: 'passport', country: 'GB', number: 'B04774921' })
      expect(ng.equals(gb)).toBe(false)
    }))

  it('makes one data key per organization however often it is asked', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const first = await activeDataKey(tx, org.id)
      expect((await activeDataKey(tx, org.id)).id).toBe(first.id)
      const rows = await tx
        .select()
        .from(organizationDataKeys)
        .where(eq(organizationDataKeys.organizationId, org.id))
      expect(rows).toHaveLength(1)
      expect(rows[0]?.wrappedKey).toHaveLength(60)
      expect(rows[0]?.kekId).toBe(keyring().current.id)
    }))
})

describe('keys', () => {
  it('rewraps every data key under a new KEK, keeping every value readable and no KYC row touched', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const old = parseKeks(`k1:${b64()}`)
      const chidi = await createBuyer(tx, org)
      const ref = { organizationId: org.id, contactId: chidi.id }
      const sealed = await sealIdNumber(tx, ref, NIN, old)
      await tx
        .update(buyerKyc)
        .set({
          idType: 'nin',
          idNumberCiphertext: sealed.ciphertext,
          idNumberKeyId: sealed.keyId,
          idNumberHash: sealed.hash,
          idNumberLast4: sealed.last4,
        })
        .where(eq(buyerKyc.contactId, chidi.id))
      const [before] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))
      const both = parseKeks(`k2:${b64()},${`k1:${old.all.get('k1')?.toString('base64')}`}`)
      expect(await rewrapDataKeys(tx, both)).toBeGreaterThanOrEqual(1)
      const [key] = await tx
        .select()
        .from(organizationDataKeys)
        .where(eq(organizationDataKeys.organizationId, org.id))
      expect(key?.kekId).toBe('k2')
      // Only the new KEK is needed now.
      const onlyNew = parseKeks(`k2:${both.current.key.toString('base64')}`)
      expect(await openIdNumber(tx, ref, sealed, onlyNew)).toBe(NIN.number)
      const [after] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))
      expect(after).toEqual(before)
    }))

  it('rotates a data key: re-encrypts and re-hashes every number and retires the old key', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const chidi = await createBuyer(tx, org)
      const { sealed } = await createKyc(tx, org, chidi, { savedBy: org.owner })
      const ring = keyring()
      expect(await rotateDataKey(tx, org.id, ring)).toEqual({
        kyc: 1,
        applications: 0,
        vendorTaxIds: 0,
        integrationSecrets: 0,
        paymentLinks: 0,
      })
      const [row] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))
      expect(row?.idNumberKeyId).not.toBe(sealed.keyId)
      expect(row?.idNumberHash?.equals(sealed.hash)).toBe(false)
      expect(row?.idNumberLast4).toBe(sealed.last4)
      const ref = { organizationId: org.id, contactId: chidi.id }
      const sealedNow = {
        ciphertext: row?.idNumberCiphertext ?? Buffer.alloc(0),
        keyId: row?.idNumberKeyId ?? '',
      }
      expect(await openIdNumber(tx, ref, sealedNow)).toBe('B04774921')
      const hash = await idHash(tx, org.id, {
        type: 'passport',
        country: 'NG',
        number: 'B04774921',
      })
      expect(hash.equals(row?.idNumberHash ?? Buffer.alloc(0))).toBe(true)
      const keys = await tx
        .select({ id: organizationDataKeys.id, status: organizationDataKeys.status })
        .from(organizationDataKeys)
        .where(eq(organizationDataKeys.organizationId, org.id))
      expect(keys.find((k) => k.id === sealed.keyId)?.status).toBe('retired')
      expect(keys.filter((k) => k.status === 'active')).toHaveLength(1)
    }))

  it('fails loudly, never with the value, when the KEK is missing or wrong', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ref = { organizationId: org.id, contactId: org.owner.id }
      const sealed = await sealIdNumber(tx, ref, NIN)
      const missing = parseKeks(`k9:${b64()}`)
      const wrong = parseKeks(`${keyring().current.id}:${b64()}`)
      for (const ring of [missing, wrong]) {
        const error = await openIdNumber(tx, ref, sealed, ring).catch((e: unknown) => e)
        expect(error).toBeInstanceOf(Error)
        expect(String((error as Error).message)).not.toContain('12345678')
      }
    }))

  it('refuses a malformed PII_KEKS without echoing it, and the placeholder in production', () => {
    const secret = b64()
    expect(kekProblems(`k1:${secret.slice(0, 20)}`, false)[0]).toMatch(/32 random bytes/)
    expect(kekProblems(`k1:${secret.slice(0, 20)}`, false)[0]).not.toContain(secret.slice(0, 20))
    expect(kekProblems(`key:${secret}`, false)[0]).toMatch(/id like k1/)
    expect(kekProblems(undefined, false)).toEqual([])
    expect(kekProblems(undefined, true)).toEqual(['PII_KEKS: Required (openssl rand -base64 32)'])
    expect(kekProblems(LOCAL_PII_KEKS, true)).toEqual([
      'PII_KEKS: Use your own key, not the local placeholder',
    ])
    expect(kekProblems(`k2:${secret},${LOCAL_PII_KEKS}`, true)).toHaveLength(1)
    expect(kekProblems(`k2:${secret}`, true)).toEqual([])
  })
})

describe('pnpm pii', () => {
  const run = async (tx: DbOrTx, args: string[]) => {
    const io = memoryIo([])
    const code = await runCommand('pii', args, {
      db: tx,
      io,
      operator: 'devops@api-1',
      mailer: createMemoryTransport(),
      now: () => new Date(),
    })
    return { code, io }
  }

  it('needs a super-admin and a reason, then rotates with a platform audit row', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const chidi = await createBuyer(tx, org)
      await createKyc(tx, org, chidi, { savedBy: org.owner })
      const admin = await createSuperAdmin(tx)
      const args = ['rotate-data-key', '--organization', org.id, '--yes']
      expect((await run(tx, args)).code).toBe(1)
      expect((await run(tx, [...args, '--by', admin.email])).code).toBe(1)
      const ok = await run(tx, [
        ...args,
        '--by',
        admin.email,
        '--reason',
        'Laptop with a dump stolen',
      ])
      expect(ok.code).toBe(0)
      expect(ok.io.output.at(-1)).toMatch(
        /ID numbers re-encrypted: 1 on KYC, 0 on applications, 0 vendor tax IDs\. Integration secrets re-encrypted: 0\. Payment links re-sealed: 0\.$/,
      )
      const [event] = await tx
        .select()
        .from(platformAuditEvents)
        .where(eq(platformAuditEvents.action, 'pii.data_key_rotated'))
      expect(event).toMatchObject({ organizationId: org.id, reason: 'Laptop with a dump stolen' })
    }))

  it('prints its help for an unknown command, and parses --organization', async () => {
    expect(parse(['rotate-data-key', '--organization', 'x']).organization).toBe('x')
    const io = memoryIo([])
    await piiCommand(
      {
        db: throwingDb(),
        io,
        operator: null,
        mailer: createMemoryTransport(),
        now: () => new Date(),
      },
      parse(['what']),
    )
    expect(io.output.join('\n')).toMatch(/rewrap/)
  })
})
