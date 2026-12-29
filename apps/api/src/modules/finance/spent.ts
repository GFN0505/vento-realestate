import { Decimal, lagosMonthOf, type SpentTile, toMoneyString } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { inCompanies } from './bills/scope'

// Spent (Finance slice 9 plan §5, decision 0072): cash out on bills, read from the ledger, never
// from `bill_payments`, so the tile and the trial balance can't drift. Per company, Σ (credit −
// debit) on bank accounts' own ledger accounts over bill-payment entries by entry date: a `paid`
// entry credits the bank, its `reversed` mirror (PR 3) debits it back in the reversal's month.
// WHT kept back is the same over 2310 and 2315. One statement over this month and last, so the
// figures are one snapshot. Like Cash, the tile is left out while no company in scope has started
// its books: a bill can't be paid before then (`before_books`), so ₦0 would say nothing.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

type Row = {
  entity_id: string
  name: string
  this_bank: string
  last_bank: string
  this_wht: string
  this_count: number
}

/** Whether any company in scope (and ?entity=) has started its books. */
async function anyStarted(ctx: Ctx, entityId: string | undefined): Promise<boolean> {
  const result = await ctx.db.execute<{ started: boolean }>(sql`
    select exists (
      select 1 from books_settings b
      where b.organization_id = ${ctx.organizationId} and b.started_at is not null
        and ${inCompanies(ctx.member, sql`b.entity_id`)}
        ${entityId ? sql`and b.entity_id = ${entityId}` : sql``}
    ) as started`)
  return result.rows[0]?.started === true
}

export async function readSpent(
  ctx: Ctx,
  input: { entityId?: string },
  today: string,
): Promise<SpentTile | undefined> {
  if (!(await anyStarted(ctx, input.entityId))) return undefined
  const now = lagosMonthOf(today, 0)
  const last = lagosMonthOf(today, -1)
  const thisMonth = sql`e.entry_date >= ${now.from}::date and e.entry_date <= ${now.to}::date`
  const result = await ctx.db.execute<Row>(sql`
    with moved as (
      select e.entity_id, e.id, e.event::text as event, e.source_id, (${thisMonth}) as this_month,
        coalesce(sum(l.credit - l.debit) filter (where a.collection_account_id is not null), 0)
          as bank,
        coalesce(sum(l.credit - l.debit) filter (where r.role is not null), 0) as wht
      from journal_entries e
      join journal_lines l on l.organization_id = e.organization_id and l.entity_id = e.entity_id
        and l.entry_id = e.id
      join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
      left join ledger_posting_roles r on r.organization_id = l.organization_id
        and r.account_id = l.account_id
        and r.role in ('wht_payable_federal', 'wht_payable_state')
      where e.organization_id = ${ctx.organizationId}
        and e.source_type = 'bill_payment' and e.event in ('paid', 'reversed')
        and e.entry_date >= ${last.from}::date and e.entry_date <= ${now.to}::date
        and ${inCompanies(ctx.member, sql`e.entity_id`)}
        ${input.entityId ? sql`and e.entity_id = ${input.entityId}` : sql``}
      group by e.entity_id, e.id, e.event, e.source_id, e.entry_date
    )
    select m.entity_id, en.name,
      coalesce(sum(m.bank) filter (where m.this_month), 0)::text as this_bank,
      coalesce(sum(m.bank) filter (where not m.this_month), 0)::text as last_bank,
      coalesce(sum(m.wht) filter (where m.this_month), 0)::text as this_wht,
      -- Live payments dated this month: a payment reversed since (in any month) isn't counted.
      (count(*) filter (where m.this_month and m.event = 'paid' and not exists (
        select 1 from journal_entries x
        where x.organization_id = ${ctx.organizationId} and x.source_type = 'bill_payment'
          and x.source_id = m.source_id and x.event = 'reversed'
      )))::int as this_count
    from moved m
    join entities en on en.organization_id = ${ctx.organizationId} and en.id = m.entity_id
    group by m.entity_id, en.name`)
  const sum = (pick: (r: Row) => string) =>
    result.rows.reduce((t, r) => t.plus(pick(r)), new Decimal(0))
  return {
    amountNgn: toMoneyString(sum((r) => r.this_bank)),
    lastMonthNgn: toMoneyString(sum((r) => r.last_bank)),
    count: result.rows.reduce((n, r) => n + r.this_count, 0),
    whtNgn: toMoneyString(sum((r) => r.this_wht)),
    perCompany: input.entityId
      ? []
      : result.rows
          .map((r) => ({ entityId: r.entity_id, name: r.name, amount: new Decimal(r.this_bank) }))
          .filter((r) => !r.amount.isZero())
          .sort((a, b) => b.amount.comparedTo(a.amount) || a.name.localeCompare(b.name))
          .map((r) => ({ entityId: r.entityId, name: r.name, amountNgn: toMoneyString(r.amount) })),
  }
}
