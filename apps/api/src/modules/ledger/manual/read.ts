import { ORPCError } from '@orpc/server'
import {
  type CameBackKind,
  type Currency,
  controlReasonNeededMessage,
  Decimal,
  type DraftList,
  type DraftProblem,
  type DraftRow,
  type FxRateSource,
  type JournalDraft,
  type JournalField,
  journalRef,
  LEDGER_DIMENSIONS,
  type LedgerDimension,
  type listDraftsInput,
  MIN_JOURNAL_LINES,
  moneyText,
  notBalancedMessage,
  STATEMENT_MESSAGES,
  TOO_FEW_LINES_MESSAGE,
  toMoneyString,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { notFound } from '@/lib/errors'
import { booksClosedError, closedFor, readBooks } from '../books'
import { type Company, companyInScopeForRead } from '../openings/round'
import { readTarget, storedTarget } from './clears'
import { checkJournalLine, journalScope, linesAccounts, type ManualLine } from './lines'

// A journal draft as the sheet reads it (Finance slice 5 plan §4 `journalDraft`, §5 "Reads"),
// and the Drafts and Waiting for approval chips. A draft's `problems` are worked out on read with
// the same checks save makes, against the chart and books as they are now and the viewer's own
// permissions: an account archived since, a requirement added since (0100's other company), a
// control line without Accounting approve, unbalanced, a reason missing, a month locked since.
// So the sheet can say why Send is off before anyone presses it.

type ReadCtx = Pick<ServiceContext, 'organizationId' | 'member'>

type DraftHead = {
  id: string
  entity_id: string
  company_name: string
  status: JournalDraft['status']
  version: number
  entry_on: string
  description: string
  reason: string | null
  created_by: string
  sent_by: string | null
  sent_at: string | null
  approval_request_id: string | null
  last_approval_request_id: string | null
  entry_id: string | null
  entry_number: number | null
  clears_unmatched_money_id: string | null
  clears_statement_line_id: string | null
}

async function draftHead(tx: DbOrTx, organizationId: string, id: string) {
  const result = await tx.execute<DraftHead>(sql`
    select d.id, d.entity_id, e.name as company_name, d.status::text as status, d.version,
      d.entry_on::text as entry_on, d.description, d.reason, cu.name as created_by,
      su.name as sent_by, d.sent_at, d.approval_request_id, d.last_approval_request_id,
      d.entry_id, je.number as entry_number, d.clears_unmatched_money_id,
      d.clears_statement_line_id
    from journal_drafts d
    join entities e on e.organization_id = d.organization_id and e.id = d.entity_id
    join users cu on cu.id = d.created_by_user_id
    left join users su on su.id = d.sent_by_user_id
    left join journal_entries je on je.organization_id = d.organization_id and je.id = d.entry_id
    where d.organization_id = ${organizationId} and d.id = ${id}
  `)
  return result.rows[0] ?? null
}

type StoredRow = {
  id: string
  position: number
  account_id: string
  code: string
  account_name: string
  control: boolean
  required: string[] | null
  debit: string
  credit: string
  currency: string
  currency_amount: string
  fx_rate: string | null
  fx_rate_source: FxRateSource | null
  fx_rate_date: string | null
  project_id: string | null
  counterparty_entity_id: string | null
  memo: string | null
}

/** A draft's lines in position order, with their accounts as they are now. */
export async function storedLines(
  tx: DbOrTx,
  organizationId: string,
  draftId: string,
): Promise<StoredRow[]> {
  const result = await tx.execute<StoredRow>(sql`
    select l.id, l.position, l.account_id, a.code, a.name as account_name,
      (a.is_control or coalesce(p.is_control, false)) as control,
      a.required_dimensions::text[] as required, l.debit::text, l.credit::text, l.currency,
      l.currency_amount::text, l.fx_rate::text, l.fx_rate_source, l.fx_rate_date::text,
      l.project_id, l.counterparty_entity_id, l.memo
    from journal_draft_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    left join ledger_accounts p on p.organization_id = a.organization_id and p.id = a.parent_id
    where l.organization_id = ${organizationId} and l.draft_id = ${draftId}
    order by l.position
  `)
  return result.rows
}

const fxOf = (r: StoredRow) =>
  r.fx_rate && r.fx_rate_source && r.fx_rate_date
    ? { rate: new Decimal(r.fx_rate).toFixed(6), source: r.fx_rate_source, date: r.fx_rate_date }
    : null

const sideOf = (r: Pick<StoredRow, 'debit'>) => (new Decimal(r.debit).gt(0) ? 'debit' : 'credit')

/** A stored line as the sheet would send it again. */
export function asInput(r: StoredRow): ManualLine {
  const fx = fxOf(r)
  return {
    accountId: r.account_id,
    side: sideOf(r),
    amount: toMoneyString(new Decimal(r.currency_amount).abs()),
    ...(fx && { fx }),
    ...(r.project_id && { projectId: r.project_id }),
    ...(r.counterparty_entity_id && { counterpartyEntityId: r.counterparty_entity_id }),
    ...(r.memo && { memo: r.memo }),
  }
}

const dimensionsOf = (r: StoredRow): LedgerDimension[] =>
  (r.required ?? []).filter((d): d is LedgerDimension =>
    (LEDGER_DIMENSIONS as readonly string[]).includes(d),
  )

function toLine(r: StoredRow, fixed: boolean): JournalDraft['lines'][number] {
  const debit = sideOf(r) === 'debit'
  return {
    id: r.id,
    position: r.position,
    accountId: r.account_id,
    code: r.code,
    accountName: r.account_name,
    side: debit ? 'debit' : 'credit',
    // A draft line is in its account's currency (checked at save): one of ours.
    currency: r.currency as Currency,
    amount: toMoneyString(new Decimal(r.currency_amount).abs()),
    fx: fxOf(r),
    ngn: toMoneyString(debit ? r.debit : r.credit),
    projectId: r.project_id,
    counterpartyEntityId: r.counterparty_entity_id,
    memo: r.memo,
    control: r.control,
    requires: dimensionsOf(r),
    fixed,
  }
}

/** The words and field of a refusal, as a problem. */
function asProblem(error: unknown, position: number | null): DraftProblem | null {
  if (!(error instanceof ORPCError)) throw error
  const data = (error.data ?? {}) as { field?: JournalField }
  return { position, field: data.field ?? 'account', message: error.message }
}

/** What would stop the draft being sent, worked out now (a draft only). */
async function problemsOf(
  tx: DbOrTx,
  ctx: ReadCtx,
  company: Company,
  head: DraftHead,
  rows: readonly StoredRow[],
  totals: { net: Decimal },
): Promise<DraftProblem[]> {
  const out: DraftProblem[] = []
  // Unlocked: this runs in consistentRead's read-only transaction, which refuses FOR SHARE.
  const books = await readBooks(tx, ctx.organizationId, company.id, { lock: false })
  const closed = books ? closedFor(books, head.entry_on) : null
  if (books && closed) {
    out.push({
      position: null,
      field: 'date',
      message: booksClosedError(books, closed, head.entry_on).message,
    })
  }
  const accounts = await linesAccounts(
    tx,
    ctx.organizationId,
    company.id,
    rows.map((r) => r.account_id),
  )
  const scope = await journalScope(tx, ctx, company, head.entry_on)
  for (const r of rows) {
    const account = accounts.get(r.account_id)
    if (!account) continue
    try {
      checkJournalLine(account, scope, asInput(r), r.position)
    } catch (error) {
      const problem = asProblem(error, r.position)
      if (problem) out.push(problem)
    }
  }
  if (rows.length < MIN_JOURNAL_LINES) {
    out.push({ position: null, field: 'account', message: TOO_FEW_LINES_MESSAGE })
  }
  if (!totals.net.isZero()) {
    const words = notBalancedMessage(moneyText(totals.net.abs(), 'NGN'))
    out.push({ position: null, field: 'amount', message: words })
  }
  const control = rows.find((r) => r.control)
  if (control && !head.reason) {
    const words = controlReasonNeededMessage(control.account_name)
    out.push({ position: null, field: 'reason', message: words })
  }
  return out
}

type Ended = {
  draft_id: string
  status: string
  ended_reason: string | null
  maker_name: string
  decided_at: string | Date | null
  decided_by: string | null
  comment: string | null
  note: string | null
}

export type CameBack = NonNullable<DraftRow['cameBack']>

/**
 * Why each draft's last request ended without posting: how, who, their note and when. From
 * `last_approval_request_id` to its request, in this organization: the rejecting decision for a
 * rejection; for a request gone out of date, the note its expiry was audited with, found through
 * the draft (the audit's target, `audit_events_org_target_idx`), never across organizations. One
 * query for a page of drafts.
 */
export async function cameBackOf(
  tx: DbOrTx,
  organizationId: string,
  draftIds: readonly string[],
): Promise<Map<string, CameBack>> {
  if (draftIds.length === 0) return new Map()
  const result = await tx.execute<Ended>(sql`
    select d.id as draft_id, q.status::text, q.ended_reason::text, q.maker_name, q.decided_at,
      rej.member_name as decided_by, rej.comment,
      (select a.metadata->>'note' from audit_events a
        where a.organization_id = d.organization_id and a.target_type = 'journal_draft'
          and a.target_id = d.id and a.action = 'approval.expired'
          and a.metadata->>'approvalRequestId' = q.id::text
        order by a.created_at desc limit 1) as note
    from journal_drafts d
    join approval_requests q on q.organization_id = d.organization_id
      and q.id = d.last_approval_request_id
    left join lateral (
      select x.member_name, x.comment from approval_decisions x
      where x.organization_id = q.organization_id and x.request_id = q.id
        and x.decision = 'reject'
      order by x.created_at desc limit 1
    ) rej on true
    where d.organization_id = ${organizationId} and d.status = 'draft'
      and d.id in (${sql.join(
        draftIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
  `)
  const out = new Map<string, CameBack>()
  for (const r of result.rows) {
    const ended = toCameBack(r)
    if (ended) out.set(r.draft_id, ended)
  }
  return out
}

function toCameBack(r: Ended): CameBack | null {
  const kind: CameBackKind | null =
    r.status === 'rejected'
      ? 'rejected'
      : r.status === 'cancelled'
        ? 'cancelled'
        : r.status === 'expired'
          ? r.ended_reason === 'stale'
            ? 'stale'
            : 'expired'
          : null
  if (!kind || !r.decided_at) return null
  const at = new Date(r.decided_at).toISOString()
  if (kind === 'rejected') return { kind, by: r.decided_by, note: r.comment, at }
  if (kind === 'cancelled') return { kind, by: r.maker_name, note: null, at }
  return { kind, by: null, note: kind === 'stale' ? r.note : null, at }
}

/** The sheet's came-back state: the list's, without the time (the sheet doesn't show it). */
async function sheetCameBack(tx: DbOrTx, organizationId: string, draftId: string) {
  const ended = (await cameBackOf(tx, organizationId, [draftId])).get(draftId)
  return ended ? { kind: ended.kind, by: ended.by, note: ended.note } : null
}

/** The draft as the sheet reads it. The caller has checked the company is in scope. */
export async function readDraft(tx: DbOrTx, ctx: ReadCtx, id: string): Promise<JournalDraft> {
  const head = await draftHead(tx, ctx.organizationId, id)
  if (!head) throw notFound()
  const company = { id: head.entity_id, name: head.company_name }
  const rows = await storedLines(tx, ctx.organizationId, head.id)
  const debits = rows.reduce((t, r) => t.plus(r.debit), new Decimal(0))
  const credits = rows.reduce((t, r) => t.plus(r.credit), new Decimal(0))
  const net = debits.minus(credits)
  const isDraft = head.status === 'draft'
  const clears = await clearsView(tx, ctx, head)
  const problems = isDraft ? await problemsOf(tx, ctx, company, head, rows, { net }) : []
  if (isDraft && clears && !clears.open) {
    problems.unshift({ position: 1, field: 'account', message: STATEMENT_MESSAGES.clears_not_open })
  }
  return {
    id: head.id,
    entityId: head.entity_id,
    companyName: head.company_name,
    status: head.status,
    version: head.version,
    entryOn: head.entry_on,
    description: head.description,
    reason: head.reason,
    lines: rows.map((r) => toLine(r, clears !== null && r.position === 1)),
    totals: {
      debits: toMoneyString(debits),
      credits: toMoneyString(credits),
      difference: toMoneyString(net.abs()),
    },
    balanced: rows.length > 0 && net.isZero(),
    problems,
    needsReason: rows.some((r) => r.control),
    createdBy: head.created_by,
    sentBy: head.sent_by,
    sentAt: head.sent_at ? new Date(head.sent_at).toISOString() : null,
    waiting:
      head.status === 'sent' && head.approval_request_id
        ? { requestId: head.approval_request_id }
        : null,
    cameBack: isDraft ? await sheetCameBack(tx, ctx.organizationId, head.id) : null,
    entry:
      head.entry_id && head.entry_number !== null
        ? { id: head.entry_id, number: journalRef(head.entry_number) }
        : null,
    clears,
  }
}

/** What the draft clears, in words, and whether it is still open to clear (slice 14). */
async function clearsView(
  tx: DbOrTx,
  ctx: ReadCtx,
  head: DraftHead,
): Promise<JournalDraft['clears']> {
  const t = storedTarget({
    clearsUnmatchedMoneyId: head.clears_unmatched_money_id,
    clearsStatementLineId: head.clears_statement_line_id,
  })
  if (!t) return null
  const found = await readTarget(tx, ctx, t, { lock: false })
  // The viewer reached the draft, so the company; a target they can't see reads as not open.
  return {
    kind: t.kind,
    id: t.id,
    label: found?.label ?? '',
    open: found ? found.open && !found.beforeStart : false,
  }
}

/** One draft. NOT_FOUND for another organization's, or one in a company outside scope. */
export async function getDraft(
  ctx: ReadCtx & Pick<ServiceContext, 'db'>,
  id: string,
): Promise<JournalDraft> {
  return consistentRead(ctx.db, async (tx) => {
    const head = await draftHead(tx, ctx.organizationId, id)
    if (!head) throw notFound()
    await companyInScopeForRead(tx, ctx, head.entity_id)
    return readDraft(tx, ctx, id)
  })
}

type ListRow = {
  id: string
  entry_on: string
  description: string
  total_debits: string
  line_count: number
  status: 'draft' | 'sent'
  created_by: string
  sent_at: string | null
}

const toRow = (r: ListRow, ended: ReadonlyMap<string, CameBack>): DraftRow => ({
  id: r.id,
  entryOn: r.entry_on,
  description: r.description,
  totalNgn: toMoneyString(r.total_debits),
  lineCount: r.line_count,
  status: r.status,
  createdBy: r.created_by,
  sentAt: r.sent_at ? new Date(r.sent_at).toISOString() : null,
  cameBack: (r.status === 'draft' && ended.get(r.id)) || null,
})

/**
 * The company's drafts and sent drafts (one status, or both), newest change first, with both
 * chips' counts (`journal_drafts_list_idx`). NOT_FOUND for a company outside scope.
 */
export async function listDrafts(
  ctx: ReadCtx & Pick<ServiceContext, 'db'>,
  input: z.output<typeof listDraftsInput>,
): Promise<DraftList> {
  return consistentRead(ctx.db, async (tx) => {
    const company = await companyInScopeForRead(tx, ctx, input.entityId)
    const statuses = input.status ? [input.status] : ['draft', 'sent']
    const where = sql`d.organization_id = ${ctx.organizationId} and d.entity_id = ${company.id}
      and d.status in (${sql.join(
        statuses.map((s) => sql`${s}::journal_draft_status`),
        sql`, `,
      )})`
    const offset = (input.page - 1) * input.pageSize
    const page = await tx.execute<ListRow>(sql`
      select d.id, d.entry_on::text as entry_on, d.description, d.total_debits::text,
        d.line_count, d.status::text as status, u.name as created_by, d.sent_at
      from journal_drafts d join users u on u.id = d.created_by_user_id
      where ${where}
      order by d.updated_at desc, d.id desc limit ${input.pageSize} offset ${offset}
    `)
    const counted = await tx.execute<{ status: string; n: number }>(sql`
      select d.status::text as status, count(*)::int as n from journal_drafts d
      where d.organization_id = ${ctx.organizationId} and d.entity_id = ${company.id}
        and d.status in ('draft', 'sent')
      group by d.status
    `)
    const drafts = page.rows.filter((r) => r.status === 'draft').map((r) => r.id)
    const ended = await cameBackOf(tx, ctx.organizationId, drafts)
    const by = new Map(counted.rows.map((r) => [r.status, r.n]))
    const counts = { draft: by.get('draft') ?? 0, sent: by.get('sent') ?? 0 }
    return {
      items: page.rows.map((r) => toRow(r, ended)),
      page: input.page,
      pageSize: input.pageSize,
      total: statuses.reduce((n, s) => n + (by.get(s) ?? 0), 0),
      counts,
    }
  })
}
