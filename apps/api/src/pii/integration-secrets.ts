import type { DbOrTx } from '@/db/client'
import { deriveKey, hmac, open, seal } from './crypto'
import type { Keyring } from './kek-format'
import { activeDataKey, type DataKey, dataKeyById, keyring } from './keyring'

// Integration secrets (decision 0061): a company's Paystack secret key, and any later
// integration's keys, sealed under the organization's data key (0041's envelope crypto) with
// their own additional data, so a ciphertext can't be opened as an ID number, a sealed value or
// another connection's key. Unlike ID numbers these are opened at runtime, by one opener that
// only the Paystack client and webhook verifier may call (module-boundaries.test.ts). Secrets
// and keys are never logged, returned or audited; screens show the last 4 characters only.

/** The sealed field on its row. Each integration names its own (WhatsApp, Mono … later). */
export type IntegrationSecretField = 'secret_key'

export type IntegrationSecretRef = {
  organizationId: string
  /** The row holding the secret (a `paystack_connections` id). */
  connectionId: string
  field: IntegrationSecretField
}

export type SealedSecret = { ciphertext: Buffer; keyId: string }

const aad = (ref: IntegrationSecretRef) =>
  `vento:secret:v1|${ref.organizationId}|${ref.connectionId}|${ref.field}`

const HASH_INFO = 'vento:secret-hash:v1'

/** Seals under a data key the caller already holds (rotation; one key read for seal and hash). */
export function sealIntegrationSecretWith(
  key: DataKey,
  ref: IntegrationSecretRef,
  plaintext: string,
): SealedSecret {
  return { ciphertext: seal(key.key, Buffer.from(plaintext, 'utf8'), aad(ref)), keyId: key.id }
}

/** Seals under the organization's active data key (made on first use). */
export async function sealIntegrationSecret(
  db: DbOrTx,
  ref: IntegrationSecretRef,
  plaintext: string,
  ring: Keyring = keyring(),
): Promise<SealedSecret> {
  return sealIntegrationSecretWith(
    await activeDataKey(db, ref.organizationId, ring),
    ref,
    plaintext,
  )
}

/**
 * The only opener (decision 0061). Throws DecryptError for a secret sealed for any other
 * organization, connection or field, or in another domain.
 */
export async function openIntegrationSecret(
  db: DbOrTx,
  ref: IntegrationSecretRef,
  sealed: SealedSecret,
  ring: Keyring = keyring(),
): Promise<string> {
  const key = await dataKeyById(db, ref.organizationId, sealed.keyId, ring)
  return open(key.key, sealed.ciphertext, aad(ref)).toString('utf8')
}

/** Opens with a key already unwrapped: key rotation only (pii/ only, by the boundary walk). */
export function openIntegrationSecretWith(
  key: DataKey,
  ref: IntegrationSecretRef,
  ciphertext: Buffer,
): string {
  return open(key.key, ciphertext, aad(ref)).toString('utf8')
}

/** HMAC-SHA256 under a key derived from the data key: "is this key already connected?" (0087). */
export function integrationSecretHashWith(dataKey: Buffer, plaintext: string): Buffer {
  return hmac(deriveKey(dataKey, HASH_INFO), plaintext)
}

/** The keyed hash under the organization's active data key, for the same-key check. */
export async function integrationSecretHash(
  db: DbOrTx,
  organizationId: string,
  plaintext: string,
  ring: Keyring = keyring(),
): Promise<Buffer> {
  return integrationSecretHashWith((await activeDataKey(db, organizationId, ring)).key, plaintext)
}

/**
 * Where integration secrets are stored, so key rotation re-seals and re-hashes them. Each row has
 * `id`, `organization_id` and these three columns (all null once a secret is wiped). The table's
 * guard must let rotation change all three together (0121's `paystack_connections_flow`).
 */
export type IntegrationSecretColumns = {
  table: string
  field: IntegrationSecretField
  ciphertext: string
  keyId: string
  hash: string
}

export const INTEGRATION_SECRET_COLUMNS: readonly IntegrationSecretColumns[] = [
  {
    table: 'paystack_connections',
    field: 'secret_key',
    ciphertext: 'secret_key_ciphertext',
    keyId: 'secret_key_key_id',
    hash: 'secret_key_hash',
  },
]
