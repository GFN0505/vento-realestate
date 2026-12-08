import { idLast4, type KycIdType } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { deriveKey, hmac, open, seal } from './crypto'
import type { Keyring } from './kek-format'
import { activeDataKey, type DataKey, dataKeyById, keyring } from './keyring'

// ID numbers (decision 0041): sealed under the organization's data key with additional data that
// names the organization, contact and field; matched by a keyed hash; shown only as the last
// four. `openIdNumber` is for the key-rotation commands only: no procedure ever returns a number.

/** What identifies a number for matching: the same number in two countries isn't the same ID. */
export type IdNumber = { type: KycIdType; country: string | null; number: string }

export type SealedIdNumber = {
  ciphertext: Buffer
  keyId: string
  hash: Buffer
  last4: string
}

type Ref = { organizationId: string; contactId: string }

const FIELD = 'id_number'
const aad = (ref: Ref) => `vento:pii:v1|${ref.organizationId}|${ref.contactId}|${FIELD}`

/** NINs and licences are Nigerian; only a passport names its country (question 14). */
const hashInput = (id: IdNumber) => `${id.type}:${id.country ?? 'NG'}:${id.number}`

/** HMAC-SHA256 under a key derived from the data key: per organization, exact match only. */
export function idHashWith(dataKey: Buffer, id: IdNumber): Buffer {
  return hmac(deriveKey(dataKey, 'vento:pii:id-hash:v1'), hashInput(id))
}

export function sealWith(key: DataKey, ref: Ref, id: IdNumber): SealedIdNumber {
  return {
    ciphertext: seal(key.key, Buffer.from(id.number, 'utf8'), aad(ref)),
    keyId: key.id,
    hash: idHashWith(key.key, id),
    last4: idLast4(id.number),
  }
}

/** Seals a normalised, validated number under the organization's active key. */
export async function sealIdNumber(
  db: DbOrTx,
  ref: Ref,
  id: IdNumber,
  ring: Keyring = keyring(),
): Promise<SealedIdNumber> {
  return sealWith(await activeDataKey(db, ref.organizationId, ring), ref, id)
}

/** The hash another buyer's same number would have, under the active key. */
export async function idHash(
  db: DbOrTx,
  organizationId: string,
  id: IdNumber,
  ring: Keyring = keyring(),
): Promise<Buffer> {
  return idHashWith((await activeDataKey(db, organizationId, ring)).key, id)
}

/** Key rotation only (pnpm pii rotate-data-key): the number, from its row. */
export async function openIdNumber(
  db: DbOrTx,
  ref: Ref,
  sealed: { ciphertext: Buffer; keyId: string },
  ring: Keyring = keyring(),
): Promise<string> {
  const key = await dataKeyById(db, ref.organizationId, sealed.keyId, ring)
  return open(key.key, sealed.ciphertext, aad(ref)).toString('utf8')
}
