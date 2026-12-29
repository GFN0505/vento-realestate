import { type SQL, sql } from 'drizzle-orm'
import type { MemberContext } from '@/access/context'

// Bills are kept per company (plan §6, Q13): a member sees the bills of the companies in their
// limit, and a member limited to projects sees none. Raw-SQL twin of entityScope.

/** `column` is one of the member's companies (true when they have them all). */
export function inCompanies(
  member: Pick<MemberContext, 'entityIds' | 'projectIds'>,
  column: SQL,
): SQL {
  if (member.projectIds !== null) return sql`false`
  if (member.entityIds === null) return sql`true`
  if (member.entityIds.length === 0) return sql`false`
  const ids = sql.join(
    member.entityIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  return sql`${column} in (${ids})`
}

/**
 * The payment whose id is `paymentId` (a column of `p`, `x` or `w`) has no reversal: it is live
 * (decision 0084). Outstanding, status, the month's small-payer sum and the bases already taken
 * read live payments only, as 0113's `bill_payments_live` does. Code-fixed text, never input.
 */
export function isLive(paymentId: 'p.id' | 'x.id' | 'w.payment_id'): SQL {
  const alias = paymentId.slice(0, 1)
  return sql.raw(`not exists (select 1 from bill_payment_reversals rv
    where rv.organization_id = ${alias}.organization_id and rv.payment_id = ${paymentId})`)
}
