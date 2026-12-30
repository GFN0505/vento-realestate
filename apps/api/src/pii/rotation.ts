import { randomBytes } from 'node:crypto'
import { and, asc, eq, ne, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  buyerKyc,
  organizationDataKeys,
  paymentLinks,
  salesApplicationDetails,
  vendorProfiles,
} from '@/db/schema'
import { applicationIdRef } from './application-ids'
import { open } from './crypto'
import { idHashWith, openWith, sealWith } from './id-numbers'
import {
  INTEGRATION_SECRET_COLUMNS,
  type IntegrationSecretColumns,
  integrationSecretHashWith,
  openIntegrationSecretWith,
  sealIntegrationSecretWith,
} from './integration-secrets'
import type { Keyring } from './kek-format'
import { type DataKey, unwrapDataKey, wrapDataKey } from './keyring'
import { openValueWith, sealValueWith } from './sealed-values'

// Key rotation (decision 0041), run by the `pnpm pii` commands, never by a request.
// - KEK: add the new key first in PII_KEKS, rewrap every data key, then remove the old KEK. No
//   row of personal data changes.
// - Data key (suspected exposure): a new active key for the organization, every ID number
//   re-encrypted and re-hashed under it (buyers' KYC, applications still holding one, decision
//   0047, and vendors' tax IDs, decision 0081), card payment links' sealed tokens (Finance slice
//   12, decision 0090) re-sealed, the old key retired. One transaction under the same lock as KYC saves, application
//   submits and Accept, so the duplicate check never compares hashes from two keys.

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
 * Values re-encrypted: buyers' KYC, applications still holding one (0047), vendor tax IDs (0081)
 * and integration secrets such as Paystack keys (0061).
 */
export type RotationResult = {
  kyc: number
  applications: number
  vendorTaxIds: number
  integrationSecrets: number
  paymentLinks: number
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
  onDone?: (tx: DbOrTx, result: RotationResult) => Promise<void>,
): Promise<RotationResult | null> {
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
    let kyc = 0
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
      kyc += rows.length
    }
    const applications = await resealApplications(
      tx,
      organizationId,
      { id: old.id, key: oldKey },
      next,
    )
    const vendorTaxIds = await resealVendorTaxIds(
      tx,
      organizationId,
      { id: old.id, key: oldKey },
      next,
    )
    const integrationSecrets = await resealIntegrationSecrets(
      tx,
      organizationId,
      { id: old.id, key: oldKey },
      next,
    )
    const paymentLinkCount = await resealPaymentLinks(
      tx,
      organizationId,
      { id: old.id, key: oldKey },
      next,
    )
    const result = {
      kyc,
      applications,
      vendorTaxIds,
      integrationSecrets,
      paymentLinks: paymentLinkCount,
    }
    await onDone?.(tx, result)
    return result
  })
}

/**
 * Applications holding a sealed ID number under the retiring key (waiting for review, or declined
 * and not yet erased): re-sealed for the same application and re-hashed under the new key, the
 * last four unchanged (the details guard allows exactly this). Returns how many.
 */
async function resealApplications(
  tx: DbOrTx,
  organizationId: string,
  oldKey: DataKey,
  next: DataKey,
): Promise<number> {
  let count = 0
  for (;;) {
    const rows = await tx
      .select({
        id: salesApplicationDetails.id,
        applicationId: salesApplicationDetails.applicationId,
        idType: salesApplicationDetails.idType,
        idIssuingCountry: salesApplicationDetails.idIssuingCountry,
        ciphertext: salesApplicationDetails.idNumberCiphertext,
      })
      .from(salesApplicationDetails)
      .where(
        and(
          eq(salesApplicationDetails.organizationId, organizationId),
          eq(salesApplicationDetails.idNumberKeyId, oldKey.id),
        ),
      )
      .orderBy(asc(salesApplicationDetails.id))
      .limit(BATCH)
    if (rows.length === 0) return count
    for (const r of rows) {
      if (!r.ciphertext) throw new Error('An application row has a key but no number')
      const ref = applicationIdRef(organizationId, r.applicationId)
      const number = openValueWith(oldKey, ref, r.ciphertext)
      const sealed = sealValueWith(next, ref, number)
      await tx
        .update(salesApplicationDetails)
        .set({
          idNumberCiphertext: sealed.ciphertext,
          idNumberKeyId: sealed.keyId,
          idNumberHash: idHashWith(next.key, {
            type: r.idType,
            country: r.idIssuingCountry,
            number,
          }),
        })
        .where(
          and(
            eq(salesApplicationDetails.organizationId, organizationId),
            eq(salesApplicationDetails.id, r.id),
          ),
        )
    }
    count += rows.length
  }
}

/**
 * Vendors' sealed tax IDs under the retiring key (decision 0081): re-sealed for the same vendor
 * and field (`tin`) and re-hashed under the new key, the last four and form unchanged. The
 * vendor's version doesn't move: nothing the person typed changed. Returns how many.
 */
async function resealVendorTaxIds(
  tx: DbOrTx,
  organizationId: string,
  oldKey: DataKey,
  next: DataKey,
): Promise<number> {
  let count = 0
  for (;;) {
    const rows = await tx
      .select({
        id: vendorProfiles.id,
        contactId: vendorProfiles.contactId,
        form: vendorProfiles.taxIdForm,
        ciphertext: vendorProfiles.taxIdCiphertext,
      })
      .from(vendorProfiles)
      .where(
        and(
          eq(vendorProfiles.organizationId, organizationId),
          eq(vendorProfiles.taxIdKeyId, oldKey.id),
        ),
      )
      .orderBy(asc(vendorProfiles.id))
      .limit(BATCH)
    if (rows.length === 0) return count
    for (const r of rows) {
      if (!r.ciphertext || !r.form) throw new Error('A vendor row has a tax ID key but no number')
      const ref = { organizationId, contactId: r.contactId }
      const number = openWith(oldKey, ref, r.ciphertext, 'tin')
      const sealed = sealWith(next, ref, { type: r.form, country: null, number }, 'tin')
      await tx
        .update(vendorProfiles)
        .set({
          taxIdCiphertext: sealed.ciphertext,
          taxIdKeyId: sealed.keyId,
          taxIdHash: sealed.hash,
        })
        .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, r.id)))
    }
    count += rows.length
  }
}

/**
 * Card payment links' sealed tokens under the retiring key (Finance slice 12, decision 0090):
 * the same token re-sealed for the same row and field, in batches; the hash is the token's, so it
 * never changes (0127's payment_links_kept allows exactly this). Returns how many.
 */
async function resealPaymentLinks(
  tx: DbOrTx,
  organizationId: string,
  oldKey: DataKey,
  next: DataKey,
): Promise<number> {
  let count = 0
  for (;;) {
    const rows = await tx
      .select({ id: paymentLinks.id, ciphertext: paymentLinks.tokenCiphertext })
      .from(paymentLinks)
      .where(
        and(
          eq(paymentLinks.organizationId, organizationId),
          eq(paymentLinks.tokenKeyId, oldKey.id),
        ),
      )
      .orderBy(asc(paymentLinks.id))
      .limit(BATCH)
    if (rows.length === 0) return count
    for (const r of rows) {
      const ref = { organizationId, rowId: r.id, field: 'payment_link' }
      const sealed = sealValueWith(next, ref, openValueWith(oldKey, ref, r.ciphertext))
      await tx
        .update(paymentLinks)
        .set({ tokenCiphertext: sealed.ciphertext, tokenKeyId: sealed.keyId })
        .where(and(eq(paymentLinks.organizationId, organizationId), eq(paymentLinks.id, r.id)))
    }
    count += rows.length
  }
}

/**
 * Integration secrets under the retiring key (decision 0061): re-sealed for the same row and
 * field and re-hashed under the new key, in batches. A wiped secret (all three null) has no key
 * and is skipped. Returns how many.
 */
export async function resealIntegrationSecrets(
  tx: DbOrTx,
  organizationId: string,
  oldKey: DataKey,
  next: DataKey,
  holders: readonly IntegrationSecretColumns[] = INTEGRATION_SECRET_COLUMNS,
): Promise<number> {
  let count = 0
  for (const h of holders) {
    const table = sql.identifier(h.table)
    const cipher = sql.identifier(h.ciphertext)
    const keyId = sql.identifier(h.keyId)
    const hash = sql.identifier(h.hash)
    for (;;) {
      const { rows } = await tx.execute<{ id: string; ciphertext: Buffer | null }>(sql`
        select id, ${cipher} as ciphertext from ${table}
        where organization_id = ${organizationId} and ${keyId} = ${oldKey.id}
        order by id
        limit ${BATCH}`)
      if (rows.length === 0) break
      for (const r of rows) {
        if (!r.ciphertext) throw new Error('An integration secret has a key but no ciphertext')
        const ref = { organizationId, connectionId: r.id, field: h.field }
        const plain = openIntegrationSecretWith(oldKey, ref, r.ciphertext)
        const sealed = sealIntegrationSecretWith(next, ref, plain)
        await tx.execute(sql`
          update ${table} set ${cipher} = ${sealed.ciphertext}, ${keyId} = ${sealed.keyId},
            ${hash} = ${integrationSecretHashWith(next.key, plain)}
          where organization_id = ${organizationId} and id = ${r.id}`)
      }
      count += rows.length
    }
  }
  return count
}
