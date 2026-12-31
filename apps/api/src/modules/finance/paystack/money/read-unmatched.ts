import {
  Decimal,
  type SubscriptionStatus,
  subscriptionRef,
  type UnmatchedFacts,
  type UnmatchedItem,
  type UnmatchedList,
  type UnmatchedReason,
  type UnmatchedRow,
  type UnmatchedStatus,
  type unmatchedInput,
  unmatchedReasonWords,
  unmatchedWhatToDo,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { notFound } from '@/lib/errors'
import { pageOffset } from '@/lib/paginate'

// Unmatched money in (Finance slice 12 plan §5 "read-unmatched.ts", §6, §7): the open rows of the
// member's companies, oldest first (unmatched_money_list_idx), with the reason in a line and what
// to do now. A member limited to projects sees none (company money isn't any project's). The
// header's naira is the sum of the naira rows the filters match, across pages. Two queries per
// page (the count and sum, then the rows), whatever its size; the item adds its suspense entry
// (or that it is inside the opening balances) and the sale's ending.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

type Row = {
  id: string
  entity_id: string
  entity_name: string
  received_on: string
  amount: string
  currency: string
  reason: UnmatchedReason
  status: UnmatchedStatus
  payer: string | null
  narration: string | null
  channel: string
  reference: string
  paid_at: string
  contact_id: string | null
  contact_name: string | null
  subscription_id: string | null
  subscription_no: number | null
  subscription_status: SubscriptionStatus | null
  ended_on: string | null
  entry_id: string | null
  posted_on: string | null
  link_outcome: string | null
}

/** The member's companies, or null when they reach none (project-limited, or no company). */
function companies(ctx: Ctx): SQL | null {
  if (ctx.member.projectIds !== null) return null
  const ids = ctx.member.entityIds
  if (ids === null) return sql``
  if (ids.length === 0) return null
  return sql`and u.entity_id in (${sql.join(
    ids.map((i) => sql`${i}::uuid`),
    sql`, `,
  )})`
}

const SELECT = sql`
  u.id, u.entity_id, e.name as entity_name, u.received_on::text as received_on,
  u.amount::text as amount, u.currency, u.reason::text as reason, u.status::text as status,
  u.payer, u.narration,
  t.channel, t.reference, t.paid_at::text as paid_at, u.contact_id, c.name as contact_name,
  u.subscription_id, s.number as subscription_no, s.status::text as subscription_status`

const JOINS = sql`
  from unmatched_money u
  join entities e on e.organization_id = u.organization_id and e.id = u.entity_id
  join paystack_transactions t on t.organization_id = u.organization_id
    and t.id = u.paystack_transaction_id
  left join contacts c on c.organization_id = u.organization_id and c.id = u.contact_id
  left join subscriptions s on s.organization_id = u.organization_id and s.id = u.subscription_id`

function factsOf(r: Row): UnmatchedFacts {
  return {
    reason: r.reason,
    receivedOn: r.received_on,
    amount: r.amount,
    currency: r.currency,
    buyerName: r.contact_name,
    sale:
      r.subscription_no !== null && r.subscription_status
        ? {
            number: subscriptionRef(r.subscription_no),
            status: r.subscription_status,
            endedOn: r.ended_on,
          }
        : null,
    postedOn: r.posted_on,
    inOpening: r.link_outcome === 'covered',
  }
}

function toRow(r: Row): UnmatchedRow {
  return {
    id: r.id,
    company: { id: r.entity_id, name: r.entity_name },
    receivedOn: r.received_on,
    amount: r.amount,
    currency: r.currency,
    reason: r.reason,
    reasonWords: unmatchedReasonWords(factsOf(r)),
    payer: r.payer,
    channel: r.channel,
    reference: r.reference,
    buyer: r.contact_id && r.contact_name ? { id: r.contact_id, name: r.contact_name } : null,
    sale:
      r.subscription_id && r.subscription_no !== null
        ? { id: r.subscription_id, number: subscriptionRef(r.subscription_no) }
        : null,
    status: r.status,
    // Finance slice 13 PR 2 adds the notes and the receipt (0130); until then no row has them.
    left: null,
    resolved: null,
    closed: null,
  }
}

export async function listUnmatched(
  ctx: Ctx,
  input: z.output<typeof unmatchedInput>,
): Promise<UnmatchedList> {
  const scope = companies(ctx)
  const empty = { items: [], page: input.page, pageSize: input.pageSize, total: 0, naira: '0.00' }
  if (scope === null) return empty
  const only = input.entityId ? sql`and u.entity_id = ${input.entityId}` : sql``
  const reason = input.reason ? sql`and u.reason = ${input.reason}::unmatched_reason` : sql``
  const sale = input.subscriptionId ? sql`and u.subscription_id = ${input.subscriptionId}` : sql``
  const { limit, offset } = pageOffset(input)
  const where = sql`where u.organization_id = ${ctx.organizationId}
    and u.status = ${input.status}::unmatched_status ${scope} ${only} ${reason} ${sale}`
  // The count and naira sum on their own (as audit-read does): a page past the end still says
  // how many there are. Neither needs the joins.
  const sums = await ctx.db.execute<{ total: number; naira: string }>(sql`
    select count(*)::int as total,
      (coalesce(sum(u.amount) filter (where u.currency = 'NGN'), 0))::text as naira
    from unmatched_money u ${where}`)
  const result = await ctx.db.execute<Row>(sql`
    select ${SELECT}, null::text as ended_on, null::uuid as entry_id, null::text as posted_on,
      null::text as link_outcome
    ${JOINS}
    ${where}
    order by u.received_on, u.id
    limit ${limit} offset ${offset}`)
  const total = sums.rows[0]?.total ?? 0
  // A sum, not a stored amount: it may pass one column's limit, so no toMoneyString here.
  const naira = new Decimal(sums.rows[0]?.naira ?? '0').toFixed(2)
  const items = result.rows.map(toRow)
  return { items, page: input.page, pageSize: input.pageSize, total, naira }
}

export async function unmatchedItem(ctx: Ctx, id: string): Promise<UnmatchedItem> {
  const scope = companies(ctx)
  if (scope === null) throw notFound()
  const result = await ctx.db.execute<Row>(sql`
    select ${SELECT},
      (select x.ended_on::text from subscription_endings x
        where x.organization_id = u.organization_id and x.subscription_id = u.subscription_id
        order by x.ended_on desc limit 1) as ended_on,
      l.entry_id, j.entry_date::text as posted_on, l.outcome::text as link_outcome
    ${JOINS}
    left join posting_links l on l.organization_id = u.organization_id
      and l.source_type = 'unmatched_money' and l.source_id = u.id and l.event = 'received'
    left join journal_entries j on j.organization_id = l.organization_id and j.id = l.entry_id
    where u.organization_id = ${ctx.organizationId} and u.id = ${id} ${scope}`)
  const r = result.rows[0]
  if (!r) throw notFound()
  const facts = factsOf(r)
  return {
    ...toRow(r),
    paidAt: new Date(r.paid_at).toISOString(),
    narration: r.narration,
    whatToDo: unmatchedWhatToDo(facts),
    posted: r.entry_id ? { entryId: r.entry_id } : null,
  }
}
