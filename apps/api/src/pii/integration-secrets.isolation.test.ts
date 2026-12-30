import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { DecryptError } from './crypto'
import {
  type IntegrationSecretColumns,
  integrationSecretHash,
  openIntegrationSecret,
  sealIntegrationSecret,
} from './integration-secrets'
import { activeDataKey, dataKeyById, keyring } from './keyring'
import { resealIntegrationSecrets, rotateDataKey } from './rotation'

// Integration secrets never cross organizations (decision 0061; Finance slice 11 plan §9), and a
// changed byte never opens.

const KEY_A = 'sk_test_PLANTEDsecret0000aaaa'
const KEY_B = 'sk_test_PLANTEDsecret0000bbbb'

const PROBE: IntegrationSecretColumns = {
  table: 'integration_secret_probe',
  field: 'secret_key',
  ciphertext: 'c',
  keyId: 'k',
  hash: 'h',
}

async function stored(tx: DbOrTx, organizationId: string, plaintext: string) {
  const [row] = (
    await tx.execute<{ id: string }>(sql`insert into integration_secret_probe (organization_id)
      values (${organizationId}) returning id`)
  ).rows
  if (!row) throw new Error('no row')
  const ref = { organizationId, connectionId: row.id, field: 'secret_key' as const }
  const sealed = await sealIntegrationSecret(tx, ref, plaintext)
  const hash = await integrationSecretHash(tx, organizationId, plaintext)
  await tx.execute(sql`update integration_secret_probe set c = ${sealed.ciphertext},
    k = ${sealed.keyId}, h = ${hash} where id = ${row.id}`)
  return { ref, sealed }
}

const read = async (tx: DbOrTx, id: string) =>
  (
    await tx.execute<{ c: Buffer; k: string; h: Buffer }>(
      sql`select c, k, h from integration_secret_probe where id = ${id}`,
    )
  ).rows[0]

describe('integration secrets across organizations', () => {
  it('rotating one organization leaves another’s row as it was', () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx)
      const b = await createOrganization(tx)
      await tx.execute(sql`create temp table integration_secret_probe (
        id uuid primary key default uuidv7(), organization_id uuid not null,
        c bytea, k uuid, h bytea) on commit drop`)
      const mine = await stored(tx, a.id, KEY_A)
      const theirs = await stored(tx, b.id, KEY_B)
      const before = await read(tx, theirs.ref.connectionId)
      const ring = keyring()
      await rotateDataKey(tx, a.id, ring)
      const old = await dataKeyById(tx, a.id, mine.sealed.keyId, ring)
      const next = await activeDataKey(tx, a.id, ring)
      expect(await resealIntegrationSecrets(tx, a.id, old, next, [PROBE])).toBe(1)
      expect(await read(tx, theirs.ref.connectionId)).toEqual(before)
      expect(await openIntegrationSecret(tx, theirs.ref, theirs.sealed)).toBe(KEY_B)
      const status = (
        await tx.execute<{ status: string }>(
          sql`select status::text from organization_data_keys where id = ${mine.sealed.keyId}`,
        )
      ).rows[0]?.status
      expect(status).toBe('retired')
    }))

  it('will not open with another organization’s data key id, or a changed byte', () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx)
      const b = await createOrganization(tx)
      const ref = { organizationId: a.id, connectionId: a.owner.id, field: 'secret_key' as const }
      const mine = await sealIntegrationSecret(tx, ref, KEY_A)
      const theirs = await sealIntegrationSecret(
        tx,
        { ...ref, organizationId: b.id, connectionId: b.owner.id },
        KEY_B,
      )
      await expect(
        openIntegrationSecret(tx, ref, { ...mine, keyId: theirs.keyId }),
      ).rejects.toThrow()
      const changed = Buffer.from(mine.ciphertext)
      changed[changed.length - 1] = (changed[changed.length - 1] ?? 0) ^ 1
      await expect(
        openIntegrationSecret(tx, ref, { ...mine, ciphertext: changed }),
      ).rejects.toBeInstanceOf(DecryptError)
    }))
})
