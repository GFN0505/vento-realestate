import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { DecryptError } from './crypto'
import { openWith } from './id-numbers'
import {
  type IntegrationSecretColumns,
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

/** A stand-in for slice 11 PR 2's paystack_connections: the three columns rotation knows. */
const PROBE: IntegrationSecretColumns = {
  table: 'integration_secret_probe',
  field: 'secret_key',
  ciphertext: 'secret_key_ciphertext',
  keyId: 'secret_key_key_id',
  hash: 'secret_key_hash',
}

async function probeTable(tx: DbOrTx) {
  await tx.execute(sql`create temp table integration_secret_probe (
    id uuid primary key default uuidv7(), organization_id uuid not null,
    secret_key_ciphertext bytea, secret_key_key_id uuid, secret_key_hash bytea
  ) on commit drop`)
}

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

  it('are re-sealed and re-hashed when the data key rotates, and the old key retires', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await probeTable(tx)
      const [row] = (
        await tx.execute<{ id: string }>(sql`insert into integration_secret_probe
          (organization_id) values (${org.id}) returning id`)
      ).rows
      if (!row) throw new Error('no probe row')
      const ref = refOf(org.id, row.id)
      const sealed = await sealIntegrationSecret(tx, ref, KEY)
      const hash = await integrationSecretHash(tx, org.id, KEY)
      await tx.execute(sql`update integration_secret_probe set secret_key_ciphertext =
        ${sealed.ciphertext}, secret_key_key_id = ${sealed.keyId}, secret_key_hash = ${hash}
        where id = ${row.id}`)
      // A wiped row (a cancelled connection) has no key and is left alone.
      await tx.execute(sql`insert into integration_secret_probe (organization_id)
        values (${org.id})`)
      const ring = keyring()
      expect(await rotateDataKey(tx, org.id, ring)).toMatchObject({ integrationSecrets: 0 })
      const old = await dataKeyById(tx, org.id, sealed.keyId, ring)
      const next = await activeDataKey(tx, org.id, ring)
      expect(next.id).not.toBe(old.id)
      expect(await resealIntegrationSecrets(tx, org.id, old, next, [PROBE])).toBe(1)
      const [after] = (
        await tx.execute<{ c: Buffer; k: string; h: Buffer }>(sql`select
          secret_key_ciphertext as c, secret_key_key_id as k, secret_key_hash as h
          from integration_secret_probe where id = ${row.id}`)
      ).rows
      if (!after) throw new Error('probe row gone')
      expect(after.k).toBe(next.id)
      expect(after.h.equals(hash)).toBe(false)
      expect(after.h.equals(await integrationSecretHash(tx, org.id, KEY))).toBe(true)
      expect(await openIntegrationSecret(tx, ref, { ciphertext: after.c, keyId: after.k })).toBe(
        KEY,
      )
      expect(await resealIntegrationSecrets(tx, org.id, old, next, [PROBE])).toBe(0)
    }))
})
