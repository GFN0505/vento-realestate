import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { discardPending } from '@/modules/finance/paystack/discard'
import { paystackWorld, prepareAs } from '@/modules/finance/paystack/paystack.test-world'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { DecryptError } from './crypto'
import { openWith } from './id-numbers'
import {
  type IntegrationSecretRef,
  integrationSecretHash,
  openIntegrationSecret,
  sealIntegrationSecret,
} from './integration-secrets'
import { activeDataKey, dataKeyById, keyring } from './keyring'
import { resealIntegrationSecrets, rotateDataKey } from './rotation'
import { openValue, sealValue } from './sealed-values'

// The integration-secrets store (decision 0061; Finance slice 11 plan §9): its own domain, so a
// Paystack key opens only for its organization, connection and field, never as an ID number or a
// sealed value (and they never open as it); its keyed hash; and key rotation.

const KEY = 'sk_test_PLANTEDsecret0000a91c'

const refOf = (organizationId: string, connectionId: string): IntegrationSecretRef => ({
  organizationId,
  connectionId,
  field: 'secret_key',
})

describe('integration secrets', () => {
  it('open what they sealed, and never hold the key in the clear', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ref = refOf(org.id, org.owner.id)
      const sealed = await sealIntegrationSecret(tx, ref, KEY)
      expect(sealed.ciphertext.includes(Buffer.from('PLANTED'))).toBe(false)
      expect(await openIntegrationSecret(tx, ref, sealed)).toBe(KEY)
    }))

  it('refuse to open for another connection, organization or field', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const other = await createOrganization(tx)
      const ref = refOf(org.id, org.owner.id)
      const sealed = await sealIntegrationSecret(tx, ref, KEY)
      await expect(
        openIntegrationSecret(tx, { ...ref, connectionId: other.owner.id }, sealed),
      ).rejects.toBeInstanceOf(DecryptError)
      await expect(
        openIntegrationSecret(tx, { ...ref, field: 'public_key' as 'secret_key' }, sealed),
      ).rejects.toBeInstanceOf(DecryptError)
      await expect(
        openIntegrationSecret(tx, { ...ref, organizationId: other.id }, sealed),
      ).rejects.toThrow()
    }))

  it('are a domain of their own: not a sealed value or an ID number, and not opened as one', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const rowId = org.owner.id
      const secret = await sealIntegrationSecret(tx, refOf(org.id, rowId), KEY)
      const asValue = { organizationId: org.id, rowId, field: 'secret_key' }
      await expect(openValue(tx, asValue, secret)).rejects.toBeInstanceOf(DecryptError)
      const key = await activeDataKey(tx, org.id)
      expect(() =>
        openWith(key, { organizationId: org.id, contactId: rowId }, secret.ciphertext),
      ).toThrow(DecryptError)
      const value = await sealValue(tx, asValue, KEY)
      await expect(openIntegrationSecret(tx, refOf(org.id, rowId), value)).rejects.toBeInstanceOf(
        DecryptError,
      )
    }))

  it('hash the same key the same way within an organization, and differently across them', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const other = await createOrganization(tx)
      const a = await integrationSecretHash(tx, org.id, KEY)
      expect((await integrationSecretHash(tx, org.id, KEY)).equals(a)).toBe(true)
      expect((await integrationSecretHash(tx, org.id, `${KEY}x`)).equals(a)).toBe(false)
      expect((await integrationSecretHash(tx, other.id, KEY)).equals(a)).toBe(false)
      expect(a.includes(Buffer.from('PLANTED'))).toBe(false)
    }))

  it('are re-sealed and re-hashed in paystack_connections when the data key rotates', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { pendingId } = await prepareAs(w.ctx.aisha, w, { key: KEY })
      // A wiped row (a discarded connection) has no key and is left alone.
      const other = await prepareAs(w.ctx.aisha, w, {
        key: `${KEY.slice(0, -4)}b22d`,
        entityId: w.parkview.id,
        account: w.access,
      })
      await discardPending(w.ctx.aisha, other.pendingId)
      const read = async () =>
        (
          await tx.execute<{ c: Buffer; k: string; h: Buffer }>(sql`select
            secret_key_ciphertext as c, secret_key_key_id as k, secret_key_hash as h
            from paystack_connections where id = ${pendingId}`)
        ).rows[0]
      const before = await read()
      if (!before) throw new Error('no connection')
      const ring = keyring()
      expect(await rotateDataKey(tx, w.org.id, ring)).toMatchObject({ integrationSecrets: 1 })
      const after = await read()
      if (!after) throw new Error('connection gone')
      const next = await activeDataKey(tx, w.org.id, ring)
      expect(after.k).toBe(next.id)
      expect(after.h.equals(before.h)).toBe(false)
      expect(after.h.equals(await integrationSecretHash(tx, w.org.id, KEY))).toBe(true)
      const ref = refOf(w.org.id, pendingId)
      expect(await openIntegrationSecret(tx, ref, { ciphertext: after.c, keyId: after.k })).toBe(
        KEY,
      )
      const old = await dataKeyById(tx, w.org.id, before.k, ring)
      expect(await resealIntegrationSecrets(tx, w.org.id, old, next)).toBe(0)
    }))
})
