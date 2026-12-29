import { addDays, type BillDueRow, billDueWords, isBillOverdue, toMoneyString } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { BILL_TARGET, BILL_VOID_ACTION } from './bills/approvals-keys'
import { inCompanies, isLive } from './bills/scope'

// Finance Home's *Bills to pay* (Finance slice 9 plan §5): approved and part-paid bills in the
// member's companies due within 7 days of the Lagos today or overdue, by due date and then what is
// left (largest first), up to `limit`, with how many there are. A bill whose void waits for
// approval can't be paid (decision 0082), so it is left out. What is left is the bill's total less
// what its live payments settled (a reversed one is left out, 0084), as You owe reads it.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

/** The window of the queue, the same as You owe's (spec copy "due this week"). */
const DUE_WITHIN_DAYS = 7

type Row = {
  id: string
  number: string
  vendor_name: string
  company_name: string
  due_date: string
  outstanding: string
  total_rows: number
}

export async function billsDue(
  ctx: Ctx,
  input: { entityId?: string },
  today: string,
  limit: number,
): Promise<{ rows: BillDueRow[]; total: number }> {
  const until = addDays(today, DUE_WITHIN_DAYS)
  const result = await ctx.db.execute<Row>(sql`
    select b.id, b.number, c.name as vendor_name, e.name as company_name, b.due_date::text,
      (b.total - o.settled)::numeric(14, 2)::text as outstanding,
      (count(*) over ())::int as total_rows
    from vendor_bills b
    join entities e on e.organization_id = b.organization_id and e.id = b.entity_id
    join contacts c on c.organization_id = b.organization_id and c.id = b.vendor_id
    cross join lateral (
      select coalesce(sum(p.settled), 0) as settled from bill_payments p
      where p.organization_id = b.organization_id and p.bill_id = b.id and ${isLive('p.id')}
    ) o
    where b.organization_id = ${ctx.organizationId}
      and b.status in ('approved', 'part_paid')
      and b.due_date <= ${until}::date
      and ${inCompanies(ctx.member, sql`b.entity_id`)}
      ${input.entityId ? sql`and b.entity_id = ${input.entityId}` : sql``}
      and not exists (
        select 1 from approval_requests q
        where q.organization_id = b.organization_id and q.action_key = ${BILL_VOID_ACTION}
          and q.subject_type = ${BILL_TARGET} and q.subject_id = b.id and q.status = 'pending'
      )
    order by b.due_date, b.total - o.settled desc, b.number, b.id
    limit ${limit}`)
  return {
    total: result.rows[0]?.total_rows ?? 0,
    rows: result.rows.map((r) => ({
      billId: r.id,
      number: r.number,
      vendorName: r.vendor_name,
      companyName: r.company_name,
      dueDate: r.due_date,
      dueWords: billDueWords(r.due_date, today),
      overdue: isBillOverdue(r.due_date, today),
      outstanding: toMoneyString(r.outstanding),
    })),
  }
}
