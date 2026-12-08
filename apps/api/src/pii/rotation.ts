import { randomBytes } from 'node:crypto'
import { and, asc, eq, ne, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { buyerKyc, organizationDataKeys } from '@/db/schema'
import { open } from './crypto'
import { sealWith } from './id-numbers'
import type { Keyring } from './kek-format'
import { type DataKey, unwrapDataKey, wrapDataKey } from './keyring'

// Key rotation (decision 0041), run by the `pnpm pii` commands, never by a request.
// - KEK: add the new key first in PII_KEKS, rewrap every data key, then remove the old KEK. No
//   row of personal data changes.
// - Data key (suspected exposure): a new active key for the organization, every ID number
//   re-encrypted and re-hashed under it, the old key retired. One transaction under the same
//   lock as KYC saves, so the duplicate check never compares hashes from two keys.

const BATCH = 500

/** Rewraps every data key not under the current KEK. Returns how many changed. */
export async function rewrapDataKeys(
  db: DbOrTx,
  ring: Keyring,
  /** Runs in the same transaction (the platform audit row), so both commit or neither. */
  onDone?: (tx: DbOrTx, rewrapped: number) => Promise<void>,
): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: organizationDataKeys.id,
        organizationId: organizationDataKeys.organizationId,
        kekId: organizationDataKeys.kekId,
        wrappedKey: organizationDataKeys.wrappedKey,
      })
      .from(organizationDataKeys)
      .where(ne(organizationDataKeys.kekId, ring.current.id))
      .orderBy(asc(organizationDataKeys.id))
      .for('update')
    for (const row of rows) {
      const dek = unwrapDataKey(ring, row.organizationId, row)
      await tx
        .update(organizationDataKeys)
        .set({ wrappedKey: wrapDataKey(ring, row.organizationId, dek), kekId: ring.current.id })
        .where(eq(organizationDataKeys.id, row.id))
    }
    await onDone?.(tx, rows.length)
    return rows.length
  })
}

/** The advisory lock KYC saves take while comparing ID hashes (kyc.service.ts). */
export async function lockKycIds(tx: DbOrTx, organizationId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`kyc-ids:${organizationId}`}::text, 0))`,
  )
}

/**
 * A new data key for the organization; every ID number re-encrypted and re-hashed under it; the
 * old one retired. Null when the organization has no data key yet (nothing to rotate).
 */
export async function rotateDataKey(
  db: DbOrTx,
  organizationId: string,
  ring: Keyring,
  /** Runs in the same transaction (the platform audit row), so both commit or neither. */
  onDone?: (tx: DbOrTx, result: { reencrypted: number }) => Promise<void>,
): Promise<{ reencrypted: number } | null> {
  return db.transaction(async (tx) => {
    await lockKycIds(tx, organizationId)
    const [old] = await tx
      .select({
        id: organizationDataKeys.id,
        kekId: organizationDataKeys.kekId,
        wrappedKey: organizationDataKeys.wrappedKey,
      })
      .from(organizationDataKeys)
      .where(
        and(
          eq(organizationDataKeys.organizationId, organizationId),
          eq(organizationDataKeys.purpose, 'pii'),
          eq(organizationDataKeys.status, 'active'),
        ),
      )
      .for('update')
    if (!old) return null
    const oldKey = unwrapDataKey(ring, organizationId, old)
    await tx
      .update(organizationDataKeys)
      .set({ status: 'retired', retiredAt: new Date() })
      .where(eq(organizationDataKeys.id, old.id))
    const [created] = await tx
      .insert(organizationDataKeys)
      .values({
        organizationId,
        purpose: 'pii',
        wrappedKey: wrapDataKey(ring, organizationId, randomBytes(32)),
        kekId: ring.current.id,
      })
      .returning({
        id: organizationDataKeys.id,
        kekId: organizationDataKeys.kekId,
        wrappedKey: organizationDataKeys.wrappedKey,
      })
    if (!created) throw new Error('The new data key could not be created')
    const next: DataKey = { id: created.id, key: unwrapDataKey(ring, organizationId, created) }
    let reencrypted = 0
    for (;;) {
      const rows = await tx
        .select({
          id: buyerKyc.id,
          contactId: buyerKyc.contactId,
          idType: buyerKyc.idType,
          idIssuingCountry: buyerKyc.idIssuingCountry,
          ciphertext: buyerKyc.idNumberCiphertext,
        })
        .from(buyerKyc)
        .where(and(eq(buyerKyc.organizationId, organizationId), eq(buyerKyc.idNumberKeyId, old.id)))
        .orderBy(asc(buyerKyc.id))
        .limit(BATCH)
      if (rows.length === 0) break
      for (const r of rows) {
        if (!r.ciphertext || !r.idType) throw new Error('A KYC row has a key but no number')
        const ref = { organizationId, contactId: r.contactId }
        const aad = `vento:pii:v1|${organizationId}|${r.contactId}|id_number`
        const number = open(oldKey, r.ciphertext, aad).toString('utf8')
        const sealed = sealWith(next, ref, {
          type: r.idType,
          country: r.idIssuingCountry,
          number,
        })
        await tx
          .update(buyerKyc)
          .set({
            idNumberCiphertext: sealed.ciphertext,
            idNumberKeyId: sealed.keyId,
            idNumberHash: sealed.hash,
          })
          .where(eq(buyerKyc.id, r.id))
      }
      reencrypted += rows.length
    }
    await onDone?.(tx, { reencrypted })
    return { reencrypted }
  })
}
