import {
  type CollectionAccountKind,
  type Currency,
  Decimal,
  type EntryDetail,
  type EntryLine,
  type entryLinesInput,
  type FxRateSource,
  hasPermission,
  journalRef,
  PHASE_LABELS,
  type ProjectPhase,
  receiptRef,
  subscriptionRef,
  toMoneyString,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { pendingRequestId } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { rawAccountLabel } from '@/lib/collection-accounts'
import { notFound } from '@/lib/errors'
import { ENTRY_TARGET, JOURNAL_ACTION } from '../manual/keys'
import { companyInScopeForRead } from '../openings/round'
import type { ViewsCtx } from './journals'
import { ENTRY_COLUMNS, type EntryHeader, journalRows } from './rows'

// One journal entry (Finance slice 4 plan §5 "Entry detail"): its header, who posted it (or
// "Posted automatically"), the opening balances' approver, its reversal links and how a reversal
// came about (§2 "Reversal states"), and its lines in pages of up to 100, by position (the
// opening entry can hold 10,000+). Another organization's entry, or one in a company outside
// the viewer's scope, is NOT_FOUND.

type Ref = { id: string; number: string }

/** The entry's header, in this organization, and its company in the viewer's scope. */
async function header(tx: DbOrTx, ctx: ViewsCtx, id: string) {
  const result = await tx.execute<EntryHeader>(sql`
    select ${ENTRY_COLUMNS} from journal_entries e
    where e.organization_id = ${ctx.organizationId} and e.id = ${id}
  `)
  const h = result.rows[0]
  if (!h) throw notFound()
  const company = await companyInScopeForRead(tx, ctx, h.entity_id)
  return { h, company }
}

async function personName(tx: DbOrTx, userId: string | null): Promise<string | null> {
  if (!userId) return null
  const result = await tx.execute<{ name: string }>(
    sql`select name from users where id = ${userId}`,
  )
  return result.rows[0]?.name ?? null
}

/** Sources an approval posts: their entries name the approver (the last approving decision). */
const APPROVED_SOURCES = new Set(['opening_balance', 'manual_journal'])

/** The approver of an opening balances or manual journal entry: the last approving decision. */
async function approver(tx: DbOrTx, organizationId: string, h: EntryHeader) {
  if (!APPROVED_SOURCES.has(h.source_type) || !h.approval_request_id) return null
  const result = await tx.execute<{ member_name: string }>(sql`
    select member_name from approval_decisions
    where organization_id = ${organizationId} and request_id = ${h.approval_request_id}
      and decision = 'approve'
    order by position desc limit 1
  `)
  return result.rows[0]?.member_name ?? null
}

/** A manual journal's drafter (its draft is the entry's source record, decision 0074). */
async function drafter(tx: DbOrTx, organizationId: string, h: EntryHeader) {
  if (h.source_type !== 'manual_journal') return null
  const result = await tx.execute<{ name: string }>(sql`
    select u.name from journal_drafts d join users u on u.id = d.created_by_user_id
    where d.organization_id = ${organizationId} and d.id = ${h.source_id}
  `)
  return result.rows[0]?.name ?? null
}

/**
 * A manual journal's reversal state (Finance slice 5 plan §5 "Reads"): the reversal waiting for
 * approval, if any, and whether this viewer may ask for one now (Accounting create, the company
 * live, not reversed, nothing waiting, and Accounting approve when a line is on a control
 * account). Null on system entries and on reversals themselves. `canReverse` is a hint for the
 * button only: Reverse journal checks everything again (reverse-checks.ts), the date and the
 * accounts included, and refuses in its own words.
 */
async function reversalState(
  tx: DbOrTx,
  ctx: ViewsCtx,
  h: EntryHeader,
  archived: boolean,
): Promise<EntryDetail['reversal']> {
  if (h.source_type !== 'manual_journal' || h.event !== 'posted') return null
  const waitingRequestId = await pendingRequestId(tx, ctx.organizationId, JOURNAL_ACTION, {
    type: ENTRY_TARGET,
    id: h.id,
  })
  const reversed = await tx.execute(sql`select 1 from journal_entries
    where organization_id = ${ctx.organizationId} and reverses_entry_id = ${h.id} limit 1`)
  const control = await tx.execute(sql`select 1 from journal_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    left join ledger_accounts p on p.organization_id = a.organization_id and p.id = a.parent_id
    where l.organization_id = ${ctx.organizationId} and l.entry_id = ${h.id}
      and (a.is_control or coalesce(p.is_control, false))
    limit 1`)
  const can = (action: 'create' | 'approve') =>
    hasPermission(ctx.member.permissions, 'accounting', action)
  const canReverse =
    waitingRequestId === null &&
    reversed.rows.length === 0 &&
    !archived &&
    can('create') &&
    (control.rows.length === 0 || can('approve'))
  return { waitingRequestId, canReverse }
}

/**
 * A reversal posted fresh because its original's key was covered by the opening balances: the
 * record's reference and day, and the company's opening entry.
 */
async function covered(tx: DbOrTx, organizationId: string, h: EntryHeader) {
  if (h.event !== 'reversed_covered') return null
  const record =
    h.source_type === 'receipt'
      ? await tx.execute<{ n: number | null; ref: string | null; on: string }>(sql`
          select number as n, null as ref, received_on::text as on from receipts
          where organization_id = ${organizationId} and id = ${h.source_id}`)
      : await tx.execute<{ n: number | null; ref: string | null; on: string }>(sql`
          select null::int as n, reference as ref, received_on::text as on from goods_receipts
          where organization_id = ${organizationId} and id = ${h.source_id}`)
  const r = record.rows[0]
  const opening = await tx.execute<{ id: string; number: number }>(sql`
    select e.id, e.number from opening_balances o
    join journal_entries e on e.organization_id = o.organization_id and e.id = o.entry_id
    where o.organization_id = ${organizationId} and o.entity_id = ${h.entity_id} and o.round = 1
  `)
  const o = opening.rows[0]
  const label =
    h.source_type === 'receipt'
      ? `receipt ${r?.n ? receiptRef(r.n) : ''}`.trim()
      : `goods received ${r?.ref ?? ''}`.trim()
  return {
    label,
    on: r?.on ?? h.entry_date,
    openingEntry: o ? { id: o.id, number: journalRef(o.number) } : null,
  }
}

/**
 * A Paystack receipt's reversal posted fresh (Finance slice 13): which way it went, the receipt
 * and the receipt's own recorded entry.
 */
async function paystackReversal(tx: DbOrTx, organizationId: string, h: EntryHeader) {
  const kind =
    h.event === 'reversed_to_suspense'
      ? ('to_suspense' as const)
      : h.event === 'reversed_to_gateway'
        ? ('to_gateway' as const)
        : null
  if (h.source_type !== 'receipt' || kind === null) return null
  const result = await tx.execute<{ n: number | null; entry_id: string | null; je: number | null }>(
    sql`select r.number as n, e.id as entry_id, e.number as je from receipts r
      left join journal_entries e on e.organization_id = r.organization_id
        and e.source_type = 'receipt' and e.source_id = r.id and e.event = 'recorded'
      where r.organization_id = ${organizationId} and r.id = ${h.source_id}`,
  )
  const r = result.rows[0]
  return {
    kind,
    receipt: { id: h.source_id, number: receiptRef(r?.n ?? 0) },
    recorded: r?.entry_id && r.je !== null ? { id: r.entry_id, number: journalRef(r.je) } : null,
  }
}

/**
 * The original a live reversal posted first (slice 3 §5): the original by System and its
 * reversal by a person, in one transaction (one `posted_at`) and one after the other (adjacent JE
 * numbers). A catch-up batch posting both as System doesn't count: nobody reversed it live.
 */
async function postedTogether(tx: DbOrTx, organizationId: string, h: EntryHeader) {
  const none = { postedWithReversal: null as Ref | null, postedEarlyFor: null as Ref | null }
  const original = !h.posted_by_user_id && !h.reverses_entry_id
  const reversal = h.posted_by_user_id !== null && h.reverses_entry_id !== null
  if (!original && !reversal) return none
  const result = await tx.execute<{ id: string; number: number }>(sql`
    select o.id, o.number from journal_entries me
    join journal_entries o on o.organization_id = me.organization_id
      and o.entity_id = me.entity_id and o.posted_at = me.posted_at
      and ${
        original
          ? sql`o.reverses_entry_id = me.id and o.posted_by_user_id is not null
              and o.number = me.number + 1`
          : sql`o.id = me.reverses_entry_id and o.posted_by_user_id is null
              and o.number = me.number - 1`
      }
    where me.organization_id = ${organizationId} and me.id = ${h.id}
  `)
  const other = result.rows[0]
  if (!other) return none
  const ref = { id: other.id, number: journalRef(other.number) }
  return original ? { ...none, postedWithReversal: ref } : { ...none, postedEarlyFor: ref }
}

async function totals(tx: DbOrTx, organizationId: string, entryId: string) {
  const result = await tx.execute<{ debits: string; credits: string }>(sql`
    select coalesce(sum(debit), 0)::text as debits, coalesce(sum(credit), 0)::text as credits
    from journal_lines where organization_id = ${organizationId} and entry_id = ${entryId}
  `)
  const t = result.rows[0]
  return {
    debits: new Decimal(t?.debits ?? 0).toFixed(2),
    credits: new Decimal(t?.credits ?? 0).toFixed(2),
  }
}

/** One entry's detail. NOT_FOUND outside the organization or the viewer's companies. */
export async function getEntry(ctx: ViewsCtx, id: string): Promise<EntryDetail> {
  return consistentRead(ctx.db, async (tx) => {
    const { h, company } = await header(tx, ctx, id)
    const [row] = await journalRows(tx, ctx.organizationId, [h])
    if (!row) throw notFound()
    return {
      ...row,
      entityId: company.id,
      companyName: company.name,
      postedBy: await personName(tx, h.posted_by_user_id),
      lineCount: h.line_count,
      approvedBy: await approver(tx, ctx.organizationId, h),
      draftedBy: await drafter(tx, ctx.organizationId, h),
      reversal: await reversalState(tx, ctx, h, company.archived),
      reason: h.reason,
      covered: await covered(tx, ctx.organizationId, h),
      paystackReversal: await paystackReversal(tx, ctx.organizationId, h),
      ...(await postedTogether(tx, ctx.organizationId, h)),
      totals: await totals(tx, ctx.organizationId, h.id),
    }
  })
}

export type LineRow = {
  position: number
  account_id: string
  code: string
  account_name: string
  debit: string
  credit: string
  currency: Currency
  currency_amount: string
  fx_rate: string | null
  fx_rate_source: FxRateSource | null
  fx_rate_date: string | null
  project_id: string | null
  project_name: string | null
  phase: ProjectPhase | null
  subscription_id: string | null
  sub_no: number | null
  buyer: string | null
  contact_id: string | null
  contact_name: string | null
  other_company: string | null
  bank_kind: CollectionAccountKind | null
  bank_name: string | null
  bank_account_name: string | null
  account_number: string | null
  memo: string | null
}

export function toEntryLine(r: LineRow): EntryLine {
  return {
    position: r.position,
    account: { id: r.account_id, code: r.code, name: r.account_name },
    debit: toMoneyString(r.debit),
    credit: toMoneyString(r.credit),
    currency: r.currency,
    currencyAmount: new Decimal(r.currency_amount).toFixed(2),
    fx:
      r.fx_rate && r.fx_rate_source && r.fx_rate_date
        ? {
            rate: new Decimal(r.fx_rate).toFixed(6),
            source: r.fx_rate_source,
            date: r.fx_rate_date,
          }
        : null,
    project: r.project_id ? { id: r.project_id, name: r.project_name ?? '' } : null,
    phase: r.phase ? PHASE_LABELS[r.phase] : null,
    // A sale or buyer a register Undo removed (0066): the line keeps the id, the row is gone.
    sale: r.subscription_id
      ? {
          id: r.subscription_id,
          ref: r.sub_no === null ? null : subscriptionRef(r.sub_no),
          buyer: r.buyer,
          removed: r.sub_no === null,
        }
      : null,
    contact: r.contact_id ? { id: r.contact_id, name: r.contact_name } : null,
    otherCompany: r.other_company,
    bankAccount:
      r.bank_kind && r.bank_name && r.bank_account_name
        ? rawAccountLabel({
            kind: r.bank_kind,
            bank_name: r.bank_name,
            account_name: r.bank_account_name,
            account_number: r.account_number,
          })
        : null,
    memo: r.memo,
  }
}

/** The line columns and names (`l` is journal_lines), for the entry and the account ledger. */
export const LINE_COLUMNS = sql`l.position, l.account_id, a.code, a.name as account_name,
  l.debit::text as debit, l.credit::text as credit, l.currency, l.currency_amount::text,
  l.fx_rate::text, l.fx_rate_source, l.fx_rate_date::text, l.project_id, p.name as project_name,
  ph.phase::text as phase, l.subscription_id, s.number as sub_no, sc.name as buyer, l.contact_id,
  c.name as contact_name, oe.name as other_company, ca.kind::text as bank_kind, ca.bank_name,
  ca.account_name as bank_account_name, ca.account_number, l.memo`

/** The joins LINE_COLUMNS names; sales and contacts are left joins (no foreign key, 0066). */
export const LINE_JOINS = sql`
  join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
  left join projects p on p.organization_id = l.organization_id and p.id = l.project_id
  left join project_phases ph on ph.organization_id = l.organization_id and ph.id = l.phase_id
  left join subscriptions s on s.organization_id = l.organization_id and s.id = l.subscription_id
  left join contacts sc on sc.organization_id = s.organization_id and sc.id = s.contact_id
  left join contacts c on c.organization_id = l.organization_id and c.id = l.contact_id
  left join entities oe on oe.organization_id = l.organization_id
    and oe.id = l.counterparty_entity_id
  left join collection_accounts ca on ca.organization_id = l.organization_id
    and ca.id = l.collection_account_id`

/** A page of an entry's lines by position (`journal_lines_position_unique`). */
export async function entryLinesPage(ctx: ViewsCtx, input: z.output<typeof entryLinesInput>) {
  return consistentRead(ctx.db, async (tx) => {
    const { h } = await header(tx, ctx, input.id)
    const offset = (input.page - 1) * input.pageSize
    const result = await tx.execute<LineRow>(sql`
      select ${LINE_COLUMNS} from journal_lines l ${LINE_JOINS}
      where l.organization_id = ${ctx.organizationId} and l.entry_id = ${h.id}
      order by l.position limit ${input.pageSize} offset ${offset}
    `)
    return {
      items: result.rows.map(toEntryLine),
      page: input.page,
      pageSize: input.pageSize,
      total: h.line_count,
    }
  })
}
