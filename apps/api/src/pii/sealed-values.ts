import type { DbOrTx } from '@/db/client'
import { open, seal } from './crypto'
import type { Keyring } from './kek-format'
import { activeDataKey, type DataKey, dataKeyById, keyring } from './keyring'

// Any short secret sealed under the organization's data key (decision 0041), bound by additional
// data to its organization, row and field, so a ciphertext copied to another row, organization or
// field fails to open. ID numbers keep their own helpers (id-numbers.ts); share link tokens
// (decision 0044) use these. Values and keys are never logged.

export type SealedRef = { organizationId: string; rowId: string; field: string }

export type SealedValue = { ciphertext: Buffer; keyId: string }

const aad = (ref: SealedRef) => `vento:sealed:v1|${ref.organizationId}|${ref.rowId}|${ref.field}`

/** Seals under a data key the caller already holds (one key read for a seal and a hash). */
export function sealValueWith(key: DataKey, ref: SealedRef, plaintext: string): SealedValue {
  return { ciphertext: seal(key.key, Buffer.from(plaintext, 'utf8'), aad(ref)), keyId: key.id }
}

/** Seals under the organization's active key (made on first use). */
export async function sealValue(
  db: DbOrTx,
  ref: SealedRef,
  plaintext: string,
  ring: Keyring = keyring(),
): Promise<SealedValue> {
  return sealValueWith(await activeDataKey(db, ref.organizationId, ring), ref, plaintext)
}

/** Opens under a data key the caller already holds (key rotation). */
export function openValueWith(key: DataKey, ref: SealedRef, ciphertext: Buffer): string {
  return open(key.key, ciphertext, aad(ref)).toString('utf8')
}

/** Opens a value sealed for exactly this ref; throws DecryptError for anything else. */
export async function openValue(
  db: DbOrTx,
  ref: SealedRef,
  sealed: SealedValue,
  ring: Keyring = keyring(),
): Promise<string> {
  const key = await dataKeyById(db, ref.organizationId, sealed.keyId, ring)
  return open(key.key, sealed.ciphertext, aad(ref)).toString('utf8')
}
