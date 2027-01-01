import { Decimal, hasPermission } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { statementQueueHome } from '@/modules/finance/statements/read'

// Finance home's queue item (Finance slice 12 plan §5 "Home and the card", §6): "2 payments in
// Unmatched money in · ₦3,100,000.00", for Finance view with `finance.paystack`, over the
// member's companies and the location filter's company. Company money: a project filter, or a
// member limited to projects, leaves it out. Absent when the queue is empty.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

export const unmatchedHomeAvailable = (ctx: Pick<Ctx, 'features' | 'member'>): boolean =>
  (ctx.features.has('finance.paystack') || ctx.features.has('finance.bank_import')) &&
  hasPermission(ctx.member.permissions, 'finance', 'view') &&
  ctx.member.projectIds === null

type Item = { count: number; naira: string; paystack?: number; bankLines?: number }

/**
 * Finance slice 14: the queue holds Paystack's rows (`finance.paystack`) and bank statement
 * credits to match (`finance.bank_import`); with statements the item says how many of each
 * ("3 Paystack, 6 bank lines").
 */
export async function unmatchedHome(ctx: Ctx, input: { entityId?: string }): Promise<Item | null> {
  const paystack = ctx.features.has('finance.paystack') ? await paystackHome(ctx, input) : null
  if (!ctx.features.has('finance.bank_import')) return paystack
  const bank = await statementQueueHome(ctx, input)
  // With no bank lines waiting the item reads as before ("2 payments …"); the split only helps
  // once bank lines are waiting too.
  if (!bank || bank.count === 0) return paystack
  const count = (paystack?.count ?? 0) + bank.count
  return {
    count,
    naira: new Decimal(paystack?.naira ?? 0).plus(bank?.naira ?? 0).toFixed(2),
    paystack: paystack?.count ?? 0,
    bankLines: bank?.count ?? 0,
  }
}

async function paystackHome(
  ctx: Ctx,
  input: { entityId?: string },
): Promise<{ count: number; naira: string } | null> {
  const ids = ctx.member.entityIds
  if (ids !== null && ids.length === 0) return null
  const scope =
    ids === null
      ? sql``
      : sql`and entity_id in (${sql.join(
          ids.map((i) => sql`${i}::uuid`),
          sql`, `,
        )})`
  const only = input.entityId ? sql`and entity_id = ${input.entityId}` : sql``
  const result = await ctx.db.execute<{ n: number; naira: string }>(sql`
    select count(*)::int as n,
      coalesce(sum(amount) filter (where currency = 'NGN'), 0)::text as naira
    from unmatched_money
    where organization_id = ${ctx.organizationId} and status = 'open' ${scope} ${only}`)
  const r = result.rows[0]
  if (!r || r.n === 0) return null
  // A sum, not a stored amount: it may pass one column's limit, so no toMoneyString here.
  return { count: r.n, naira: new Decimal(r.naira).toFixed(2) }
}
