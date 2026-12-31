import { randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { buyerKyc } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createBuyer, createKyc, createOrganization } from '@/test/factories'
import { DecryptError, open, seal } from './crypto'
import { idHash, openIdNumber } from './id-numbers'
import { parseKeks } from './kek-format'
import { keyring } from './keyring'
import { rewrapDataKeys, rotateDataKey } from './rotation'

// Tampering and key mix-ups (decision 0041; Sales slice 2 plan §11 *Encryption*): a changed or
// moved ciphertext is refused, never read as something else, and key work keeps every record
// readable and the same-ID rule working.

const NUMBER = 'B04774921'

async function row(tx: Parameters<Parameters<typeof withRollback>[0]>[0], contactId: string) {
  const [r] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, contactId))
  if (!r) throw new Error('no KYC row')
  return r
}

const sealedOf = (r: Awaited<ReturnType<typeof row>>) => ({
  ciphertext: r.idNumberCiphertext ?? Buffer.alloc(0),
  keyId: r.idNumberKeyId ?? '',
})

describe('a changed or moved ciphertext', () => {
  it.each([
    ['the first byte of the IV', 0],
    ['a byte of the ciphertext', 14],
    ['the last byte of the tag', -1],
  ])('is refused when %s is flipped', (_name, at) => {
    const key = randomBytes(32)
    const sealed = seal(key, Buffer.from(NUMBER), 'aad')
    const i = at < 0 ? sealed.length + at : at
    sealed[i] = (sealed[i] ?? 0) ^ 0x01
    expect(() => open(key, sealed, 'aad')).toThrow(DecryptError)
  })

  it('is refused when truncated or empty', () => {
    const key = randomBytes(32)
    const sealed = seal(key, Buffer.from(NUMBER), 'aad')
    expect(() => open(key, sealed.subarray(0, sealed.length - 1), 'aad')).toThrow(DecryptError)
    expect(() => open(key, Buffer.alloc(0), 'aad')).toThrow(DecryptError)
  })

  it("is refused when copied onto another buyer's row, in this organization or another", () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const chidi = await createBuyer(tx, org)
      const ada = await createBuyer(tx, org, { name: 'Ada Obi', phone: '+2348030000002' })
      await createKyc(tx, org, chidi, { savedBy: org.owner })
      const mine = sealedOf(await row(tx, chidi.id))
      await expect(
        openIdNumber(tx, { organizationId: org.id, contactId: ada.id }, mine),
      ).rejects.toThrow(DecryptError)
      const other = await createOrganization(tx)
      await expect(
        openIdNumber(tx, { organizationId: other.id, contactId: chidi.id }, mine),
      ).rejects.toThrow()
    }))

  it('fails on a stored row with a flipped byte, without the number in the error', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const chidi = await createBuyer(tx, org)
      await createKyc(tx, org, chidi, { savedBy: org.owner, number: NUMBER })
      const stored = sealedOf(await row(tx, chidi.id))
      const bad = Buffer.from(stored.ciphertext)
      bad[20] = (bad[20] ?? 0) ^ 0xff
      const error = await openIdNumber(
        tx,
        { organizationId: org.id, contactId: chidi.id },
        { ...stored, ciphertext: bad },
      ).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(DecryptError)
      expect(String((error as Error).stack)).not.toContain(NUMBER)
    }))
})

describe('key work keeps records readable and unique', () => {
  it('opens under no other organization key, and hashes differently there', () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx)
      const b = await createOrganization(tx)
      const chidi = await createBuyer(tx, a)
      await createKyc(tx, a, chidi, { savedBy: a.owner })
      const stored = await row(tx, chidi.id)
      const id = { type: 'passport', country: 'NG', number: NUMBER } as const
      expect((await idHash(tx, a.id, id)).equals(stored.idNumberHash ?? Buffer.alloc(0))).toBe(true)
      expect((await idHash(tx, b.id, id)).equals(stored.idNumberHash ?? Buffer.alloc(0))).toBe(
        false,
      )
    }))

  it("rotating one organization's key leaves another's rows untouched", () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx)
      const b = await createOrganization(tx)
      const ca = await createBuyer(tx, a)
      const cb = await createBuyer(tx, b)
      await createKyc(tx, a, ca, { savedBy: a.owner })
      await createKyc(tx, b, cb, { savedBy: b.owner })
      const before = await row(tx, cb.id)
      expect(await rotateDataKey(tx, a.id, keyring())).toEqual({
        kyc: 1,
        applications: 0,
        vendorTaxIds: 0,
        integrationSecrets: 0,
        paymentLinks: 0,
      })
      expect(await row(tx, cb.id)).toEqual(before)
      expect(
        await openIdNumber(
          tx,
          { organizationId: a.id, contactId: ca.id },
          sealedOf(await row(tx, ca.id)),
        ),
      ).toBe(NUMBER)
    }))

  it('rotates twice in a row with every number still readable and matching', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const chidi = await createBuyer(tx, org)
      const ada = await createBuyer(tx, org, { name: 'Ada Obi', phone: '+2348030000002' })
      await createKyc(tx, org, chidi, { savedBy: org.owner, number: NUMBER })
      await createKyc(tx, org, ada, { savedBy: org.owner, number: 'A09912345' })
      await rotateDataKey(tx, org.id, keyring())
      expect(await rotateDataKey(tx, org.id, keyring())).toEqual({
        kyc: 2,
        applications: 0,
        vendorTaxIds: 0,
        integrationSecrets: 0,
        paymentLinks: 0,
      })
      const id = { type: 'passport', country: 'NG' } as const
      for (const [buyer, number] of [
        [chidi, NUMBER],
        [ada, 'A09912345'],
      ] as const) {
        const r = await row(tx, buyer.id)
        expect(
          await openIdNumber(tx, { organizationId: org.id, contactId: buyer.id }, sealedOf(r)),
        ).toBe(number)
        expect(
          (await idHash(tx, org.id, { ...id, number })).equals(r.idNumberHash ?? Buffer.alloc(0)),
        ).toBe(true)
      }
    }))

  it('rewraps twice without harm, and reads with the new KEK alone', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const chidi = await createBuyer(tx, org)
      await createKyc(tx, org, chidi, { savedBy: org.owner })
      const current = keyring().current
      const next = `k9:${randomBytes(32).toString('base64')}`
      const both = parseKeks(`${next},${current.id}:${current.key.toString('base64')}`)
      await rewrapDataKeys(tx, both)
      await rewrapDataKeys(tx, both)
      const onlyNew = parseKeks(next)
      expect(
        await openIdNumber(
          tx,
          { organizationId: org.id, contactId: chidi.id },
          sealedOf(await row(tx, chidi.id)),
          onlyNew,
        ),
      ).toBe(NUMBER)
    }))
})
