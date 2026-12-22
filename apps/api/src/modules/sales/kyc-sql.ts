import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { findRuleOn } from '@/platform/statutory'

// KYC satisfied, in SQL (slice 6 plan §4): the twin of activation.ts `kycNeed` for lists and Home,
// with a parity test. The source-of-funds rule is read once per call (statutory data, decision
// 0005), then the condition is pure SQL on buyer_kyc_org_contact_unique.

/** The verified source-of-funds threshold in naira, or 'always' (no rule, or not verified yet). */
export type SourceOfFundsAt = string | 'always'

/** What `sourceOfFundsRequired` reads, read once for a list or Home. */
export async function sourceOfFundsAt(db: DbOrTx, today: string): Promise<SourceOfFundsAt> {
  const rule = await findRuleOn(db, 'aml.source_of_funds_threshold', today)
  return rule && rule.verifiedAt !== null ? rule.value : 'always'
}

/**
 * Whether the buyer of one subscription (the alias `s`) satisfies KYC on `today`: verified, ID
 * not expired (expires on today is still fine), and source of funds given when the sale's naira
 * price reaches the rule (or always without a verified rule).
 */
export function kycSatisfiedSql(s: SQL, today: string, sof: SourceOfFundsAt): SQL<boolean> {
  const sofNotNeeded =
    sof === 'always' ? sql`false` : sql`${s}.contract_price_ngn < ${sof}::numeric`
  return sql<boolean>`exists (select 1 from buyer_kyc k
    where k.organization_id = ${s}.organization_id and k.contact_id = ${s}.contact_id
      and k.status = 'verified'
      and (k.id_expires_on is null or k.id_expires_on >= ${today}::date)
      and (k.source_of_funds is not null or ${sofNotNeeded}))`
}
