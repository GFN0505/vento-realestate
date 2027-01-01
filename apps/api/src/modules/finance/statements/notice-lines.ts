import { NOTICE_LINES_MAX, type NoticeLines } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { notFound } from '@/lib/errors'
import { companySql, reaches } from './access'
import { lineRows } from './line-rows'

// Three ways to get paid B4 (reconciled plan): a buyer's transfer notice and an imported
// statement line are suggestions to each other, never Exact. This is the notice's side: the
// open credits in the notice's company whose proposal names the notice's sale, for the same
// amount and currency, oldest first. It reads the notice in the member's companies first, so
// another organization's or company's notice is NOT_FOUND, as is a member limited to projects.
// The line's own side needs nothing new (the page reads the sale's waiting notices).

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

const OPEN_CREDIT = sql.raw(
  `l.direction = 'credit' and l.match is null and l.proposal <> 'before_start'`,
)

type Notice = { entity_id: string; subscription_id: string; amount: string; currency: string }

export async function noticeLines(ctx: Ctx, input: { noticeId: string }): Promise<NoticeLines> {
  // The notices are the payment page's: without it there is no notice to suggest for.
  if (!ctx.features.has('finance.payment_page')) throw notFound()
  const scope = companySql(ctx, 'l')
  if (scope === null) throw notFound()
  const r = await ctx.db.execute<Notice>(sql`
    select entity_id, subscription_id, amount::text as amount, currency from transfer_notices
    where organization_id = ${ctx.organizationId} and id = ${input.noticeId}`)
  const n = r.rows[0]
  if (!n || !reaches(ctx, n.entity_id)) throw notFound()
  const items = await lineRows(
    ctx.db,
    ctx.organizationId,
    sql`where l.organization_id = ${ctx.organizationId} and l.entity_id = ${n.entity_id}
      and l.proposed_subscription_id = ${n.subscription_id}
      and l.amount = ${n.amount}::numeric and l.currency = ${n.currency} and ${OPEN_CREDIT}
      order by l.line_on, l.id limit ${NOTICE_LINES_MAX}`,
  )
  return { items }
}
