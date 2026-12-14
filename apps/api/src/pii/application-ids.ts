import { idLast4 } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { type IdNumber, idHashWith, type SealedIdNumber } from './id-numbers'
import type { Keyring } from './kek-format'
import { activeDataKey, keyring } from './keyring'
import { type SealedRef, sealValueWith } from './sealed-values'

// An application's ID number (decision 0047): sealed with `sealed-values` under the organization's
// active key, its additional data naming the application and the field, so the ciphertext opens
// only for that application. Hashed with the KYC keyed hash (id-numbers.ts), so the duplicate check
// compares it with `buyer_kyc.id_number_hash` directly. The plaintext is never returned, logged or
// stored; Accept re-seals it for the buyer (PR 3, `resealForContact`).

export const APPLICATION_ID_FIELD = 'application_id_number'

export function applicationIdRef(organizationId: string, applicationId: string): SealedRef {
  return { organizationId, rowId: applicationId, field: APPLICATION_ID_FIELD }
}

/** Seals and hashes a normalised, validated number for this application: one key read. */
export async function sealApplicationId(
  tx: DbOrTx,
  organizationId: string,
  applicationId: string,
  id: IdNumber,
  ring: Keyring = keyring(),
): Promise<SealedIdNumber> {
  const key = await activeDataKey(tx, organizationId, ring)
  const sealed = sealValueWith(key, applicationIdRef(organizationId, applicationId), id.number)
  return { ...sealed, hash: idHashWith(key.key, id), last4: idLast4(id.number) }
}
