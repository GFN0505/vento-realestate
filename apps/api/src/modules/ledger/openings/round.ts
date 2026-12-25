import {
  APPROVAL_COPY,
  COMPANY_LEVEL_MESSAGE,
  type Currency,
  cancelledForLeaverText,
  Decimal,
  type FxRateSource,
  hasPermission,
  journalRef,
  type LateOpening,
  OPENINGS_CHANGED_MESSAGE,
  type OpeningLine,
  type OpeningRound,
  toMoneyString,
  WORKED_OUT_KINDS,
  WORKED_OUT_ROLES,
  type WorkedOut,
  type WorkedOutKind,
} from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import type { DbOrTx } from '@/db/client'
import { entities, openingBalances } from '@/db/schema'
import { forbidden, notFound } from '@/lib/errors'
import type { DraftLine } from '../lines'
import { countedGrnIds, type WorkedOutLine, workedOutLines } from './worked-out'

// One round of a company's opening balances as the page and the plug-in read it (Finance slice 3
// plan §4 `openingRound`). The typed lines are stored; the worked-out lines are worked out on
// read while the round waits (with the deliveries counted now for a draft, the frozen set once
// sent), and read back from the opening entry once posted. Totals add both.

export type OpeningsCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>
export type Company = { id: string; name: string }
export type RoundRow = typeof openingBalances.$inferSelect

export const OPENINGS_STALE_MESSAGE =
  'Someone changed these opening balances. Check them and try again.'

/** The books are kept per company (decision 0060): a member limited to projects has none. */
export function assertCompanyLevel(ctx: Pick<ServiceContext, 'member'>): void {
  if (ctx.member.projectIds !== null) {
    throw forbidden('company_level_required', COMPANY_LEVEL_MESSAGE)
  }
}

/** A live company of the organization, in the viewer's scope; NOT_FOUND otherwise. */
export async function companyInScope(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  entityId: string,
): Promise<Company> {
  assertCompanyLevel(ctx)
  const [row] = await tx
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, ctx.organizationId),
        eq(entities.id, entityId),
        isNull(entities.archivedAt),
        entityScope(ctx.member, entities.id),
      ),
    )
  if (!row) throw notFound()
  return row
}

/**
 * For reads only (Finance slice 4's ledger views): a company of the organization in the viewer's
 * scope, archived or not, since an archived company's books stay readable for audit and tax
 * (records kept for their retention period). Writes keep `companyInScope`, which refuses archived
 * companies. NOT_FOUND outside the organization or scope.
 */
export async function companyInScopeForRead(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  entityId: string,
): Promise<Company & { archived: boolean }> {
  assertCompanyLevel(ctx)
  const [row] = await tx
    .select({ id: entities.id, name: entities.name, archivedAt: entities.archivedAt })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, ctx.organizationId),
        eq(entities.id, entityId),
        entityScope(ctx.member, entities.id),
      ),
    )
  if (!row) throw notFound()
  return { id: row.id, name: row.name, archived: row.archivedAt !== null }
}

export type BooksFacts = {
  ledgerStartOn: string | null
  openingSentAt: Date | null
  startedAt: Date | null
  lockedThrough: string | null
}

/** The books row (FOR UPDATE when asked: send, execute and release hold it). */
export async function booksFacts(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  lock = false,
): Promise<BooksFacts | null> {
  const result = await tx.execute<{
    ledger_start_on: string | null
    opening_sent_at: string | null
    started_at: string | null
    locked_through: string | null
  }>(sql`
    select ledger_start_on::text, opening_sent_at, started_at, locked_through::text
    from books_settings where organization_id = ${organizationId} and entity_id = ${entityId}
    ${lock ? sql`for update` : sql``}
  `)
  const r = result.rows[0]
  if (!r) return null
  return {
    ledgerStartOn: r.ledger_start_on,
    openingSentAt: r.opening_sent_at ? new Date(r.opening_sent_at) : null,
    startedAt: r.started_at ? new Date(r.started_at) : null,
    lockedThrough: r.locked_through,
  }
}

/** The company's latest round (the open one, if any), FOR UPDATE when asked. */
export async function latestRound(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  lock = false,
): Promise<RoundRow | null> {
  const q = tx
    .select()
    .from(openingBalances)
    .where(
      and(
        eq(openingBalances.organizationId, organizationId),
        eq(openingBalances.entityId, entityId),
      ),
    )
    .orderBy(sql`${openingBalances.round} desc`)
    .limit(1)
  const [row] = lock ? await q.for('update') : await q
  return row ?? null
}

type TypedRow = {
  id: string
  position: number
  account_id: string
  code: string
  account_name: string
  debit: string
  credit: string
  currency: string
  currency_amount: string
  fx_rate: string | null
  fx_rate_source: FxRateSource | null
  fx_rate_date: string | null
  project_id: string | null
  counterparty_entity_id: string | null
  collection_account_id: string | null
  memo: string | null
  file_row: number | null
}

/** The round's typed lines in position order, with their accounts. */
export async function typedRows(
  tx: DbOrTx,
  organizationId: string,
  openingId: string,
): Promise<TypedRow[]> {
  const result = await tx.execute<TypedRow>(sql`
    select l.id, l.position, l.account_id, a.code, a.name as account_name, l.debit::text,
      l.credit::text, l.currency, l.currency_amount::text, l.fx_rate::text, l.fx_rate_source,
      l.fx_rate_date::text, l.project_id, l.counterparty_entity_id, a.collection_account_id,
      l.memo, l.file_row
    from opening_balance_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where l.organization_id = ${organizationId} and l.opening_id = ${openingId}
    order by l.position
  `)
  return result.rows
}

const fxOf = (r: Pick<TypedRow, 'fx_rate' | 'fx_rate_source' | 'fx_rate_date'>) =>
  r.fx_rate && r.fx_rate_source && r.fx_rate_date
    ? { rate: new Decimal(r.fx_rate).toFixed(6), source: r.fx_rate_source, date: r.fx_rate_date }
    : null

export function toOpeningLine(r: TypedRow): OpeningLine {
  const debit = new Decimal(r.debit).gt(0)
  return {
    id: r.id,
    position: r.position,
    accountId: r.account_id,
    code: r.code,
    accountName: r.account_name,
    side: debit ? 'debit' : 'credit',
    // A typed line's currency is its account's (0093's guard): one of ours.
    currency: r.currency as Currency,
    amount: toMoneyString(new Decimal(r.currency_amount).abs()),
    fx: fxOf(r),
    ngn: toMoneyString(debit ? r.debit : r.credit),
    projectId: r.project_id,
    counterpartyEntityId: r.counterparty_entity_id,
    memo: r.memo,
    fileRow: r.file_row,
  }
}

/** A typed line as the opening entry posts it: its own account, a bank account's own named. */
export function typedDraftLine(r: TypedRow): DraftLine {
  const l = toOpeningLine(r)
  return {
    target: { accountId: r.account_id },
    side: l.side,
    ngn: l.ngn,
    currency: l.currency,
    amount: l.amount,
    fx: l.fx,
    dims: {
      projectId: r.project_id,
      counterpartyEntityId: r.counterparty_entity_id,
      collectionAccountId: r.collection_account_id,
    },
    memo: r.memo,
  }
}

const ROLE_KIND = new Map<string, WorkedOutKind>(
  WORKED_OUT_KINDS.map((k) => [WORKED_OUT_ROLES[k], k]),
)

/**
 * A posted round's worked-out lines, read back from its entry by the accounts' roles. With
 * `undone`, also the `undone_covered` entries since (a register import undone after the start),
 * so a sale taken out shows its offset and nets to nothing.
 */
async function postedWorkedOut(
  tx: DbOrTx,
  organizationId: string,
  round: RoundRow,
  undone = false,
): Promise<WorkedOutResultLike> {
  if (!round.entryId) return { lines: [], counts: zeroCounts() }
  const entries = undone
    ? sql`(l.entry_id = ${round.entryId} or l.entry_id in (select e.id from journal_entries e
        where e.organization_id = ${organizationId} and e.entity_id = ${round.entityId}
          and e.source_type = 'opening_position' and e.event = 'undone_covered'))`
    : sql`l.entry_id = ${round.entryId}`
  const result = await tx.execute<{
    role: string
    debit: string
    credit: string
    currency: string
    currency_amount: string
    fx_rate: string | null
    fx_rate_source: FxRateSource | null
    fx_rate_date: string | null
    project_id: string | null
    subscription_id: string | null
    contact_id: string | null
  }>(sql`
    select r.role::text as role, l.debit::text, l.credit::text, l.currency,
      l.currency_amount::text, l.fx_rate::text, l.fx_rate_source, l.fx_rate_date::text,
      l.project_id, l.subscription_id, l.contact_id
    from journal_lines l
    join ledger_posting_roles r on r.organization_id = l.organization_id and r.account_id = l.account_id
    where l.organization_id = ${organizationId} and ${entries}
      and r.role::text in (${sql.join(
        WORKED_OUT_KINDS.map((k) => sql`${WORKED_OUT_ROLES[k]}`),
        sql`, `,
      )})
    order by l.entry_id = ${round.entryId} desc, l.entry_id, l.position
  `)
  const lines: WorkedOutLine[] = result.rows.flatMap((r) => {
    const kind = ROLE_KIND.get(r.role)
    if (!kind) return []
    const debit = new Decimal(r.debit).gt(0)
    return [
      {
        kind,
        target: { role: WORKED_OUT_ROLES[kind] },
        side: debit ? ('debit' as const) : ('credit' as const),
        ngn: toMoneyString(debit ? r.debit : r.credit),
        currency: r.currency,
        amount: toMoneyString(new Decimal(r.currency_amount).abs()),
        fx: fxOf(r),
        dims: {
          projectId: r.project_id,
          subscriptionId: r.subscription_id,
          contactId: r.contact_id,
        },
      },
    ]
  })
  const sales = (kind: WorkedOutKind) =>
    new Set(lines.filter((l) => l.kind === kind).map((l) => l.dims.subscriptionId)).size
  return {
    lines,
    counts: {
      buyer_money_held: sales('buyer_money_held'),
      buyer_charges_held: sales('buyer_charges_held'),
      refunds_payable: sales('refunds_payable'),
      goods_not_billed: round.countedGrnIds.length,
    },
  }
}

type WorkedOutResultLike = { lines: WorkedOutLine[]; counts: Record<WorkedOutKind, number> }

const zeroCounts = (): Record<WorkedOutKind, number> => ({
  buyer_money_held: 0,
  buyer_charges_held: 0,
  refunds_payable: 0,
  goods_not_billed: 0,
})

/**
 * Round 1's worked-out lines: from the entry once posted; else as at the start, with the frozen
 * deliveries once sent and those counted now while a draft. None for adjustments, or with no
 * start date yet.
 */
export async function workedOutOf(
  tx: DbOrTx,
  organizationId: string,
  round: RoundRow,
  startOn: string | null,
  options: { undone?: boolean } = {},
): Promise<WorkedOutResultLike> {
  if (round.round !== 1 || !startOn) return { lines: [], counts: zeroCounts() }
  if (round.status === 'posted') {
    return postedWorkedOut(tx, organizationId, round, options.undone ?? false)
  }
  const company = { organizationId, entityId: round.entityId, startOn }
  const counted = round.status === 'sent' ? round.countedGrnIds : await countedGrnIds(tx, company)
  return workedOutLines(tx, { ...company, countedGrnIds: counted })
}

/** The four worked-out accounts' code and name in this organization. */
async function roleAccounts(tx: DbOrTx, organizationId: string) {
  const result = await tx.execute<{ role: string; code: string; name: string }>(sql`
    select r.role::text as role, a.code, a.name from ledger_posting_roles r
    join ledger_accounts a on a.organization_id = r.organization_id and a.id = r.account_id
    where r.organization_id = ${organizationId}
  `)
  return new Map(result.rows.map((r) => [r.role, r]))
}

/** One summary per worked-out kind that has lines: naira net held, and per foreign currency. */
export async function workedOutSummary(
  tx: DbOrTx,
  organizationId: string,
  worked: WorkedOutResultLike,
): Promise<WorkedOut[]> {
  if (worked.lines.length === 0) return []
  const accounts = await roleAccounts(tx, organizationId)
  return WORKED_OUT_KINDS.flatMap((kind) => {
    const mine = worked.lines.filter((l) => l.kind === kind)
    if (mine.length === 0) return []
    const signed = (l: WorkedOutLine, v: string) =>
      l.side === 'credit' ? new Decimal(v) : new Decimal(v).negated()
    const ngn = mine.reduce((t, l) => t.plus(signed(l, l.ngn)), new Decimal(0))
    const foreign = new Map<string, Decimal>()
    for (const l of mine.filter((x) => x.currency !== 'NGN')) {
      foreign.set(l.currency, (foreign.get(l.currency) ?? new Decimal(0)).plus(signed(l, l.amount)))
    }
    const account = accounts.get(WORKED_OUT_ROLES[kind])
    return [
      {
        kind,
        code: account?.code ?? '',
        accountName: account?.name ?? '',
        count: worked.counts[kind],
        ngn: toMoneyString(ngn.abs()),
        foreign: [...foreign.entries()]
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([currency, amount]) => ({
            currency: currency as Currency,
            amount: toMoneyString(amount.abs()),
          })),
      },
    ]
  })
}

/** Debits and credits of every line, typed and worked out. */
export function totalsOf(lines: readonly Pick<DraftLine, 'side' | 'ngn'>[]) {
  let debits = new Decimal(0)
  let credits = new Decimal(0)
  for (const l of lines) {
    if (l.side === 'debit') debits = debits.plus(l.ngn)
    else credits = credits.plus(l.ngn)
  }
  return { debits, credits, net: debits.minus(credits) }
}

/** What came back: the last request that ended without posting, in the words it ended with. */
async function cameBackNote(
  tx: DbOrTx,
  organizationId: string,
  requestId: string,
  viewerMemberId: string,
): Promise<{ note: string; cancelled: boolean } | null> {
  const result = await tx.execute<{
    status: string
    ended_reason: string | null
    maker_name: string
    maker_member_id: string
    decided_by: string | null
    comment: string | null
    note: string | null
  }>(sql`
    select q.status::text, q.ended_reason::text, q.maker_name, q.maker_member_id,
      (select d.member_name from approval_decisions d where d.organization_id = q.organization_id
        and d.request_id = q.id and d.decision = 'reject' order by d.created_at desc limit 1)
        as decided_by,
      (select d.comment from approval_decisions d where d.organization_id = q.organization_id
        and d.request_id = q.id and d.decision = 'reject' order by d.created_at desc limit 1)
        as comment,
      (select a.metadata->>'note' from audit_events a where a.organization_id = q.organization_id
        and a.action = 'approval.expired' and a.metadata->>'approvalRequestId' = q.id::text
        order by a.created_at desc limit 1) as note
    from approval_requests q where q.organization_id = ${organizationId} and q.id = ${requestId}
  `)
  const r = result.rows[0]
  if (!r) return null
  if (r.status === 'rejected') {
    const by = r.decided_by ?? 'the approver'
    const note = r.comment ? `Rejected by ${by}: ${r.comment}` : `Rejected by ${by}.`
    return { note, cancelled: false }
  }
  if (r.status === 'expired') {
    const note =
      r.ended_reason === 'stale' ? (r.note ?? OPENINGS_CHANGED_MESSAGE) : APPROVAL_COPY.expired
    return { note, cancelled: false }
  }
  if (r.status === 'cancelled') {
    if (r.ended_reason === 'maker_left') {
      return { note: cancelledForLeaverText(r.maker_name), cancelled: true }
    }
    const mine = r.maker_member_id === viewerMemberId
    return {
      note: mine ? 'You cancelled the request.' : `Cancelled by ${r.maker_name}.`,
      cancelled: true,
    }
  }
  return null
}

/** Round 1, not yet posted: register imports whose paid to date is dated after the start. */
export async function lateOpenings(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  startOn: string,
): Promise<LateOpening[]> {
  const result = await tx.execute<{
    job_id: string
    file_name: string
    project_name: string
    as_at: string
    sales: number
  }>(sql`
    select j.id as job_id, j.file_name, p.name as project_name,
      max(r.received_on)::text as as_at, count(distinct r.subscription_id)::int as sales
    from receipts r
    join import_jobs j on j.organization_id = r.organization_id and j.id = r.import_job_id
    join projects p on p.organization_id = j.organization_id and p.id = j.project_id
    where r.organization_id = ${organizationId} and r.entity_id = ${entityId}
      and r.kind = 'opening' and r.received_on > ${startOn}
    group by j.id, j.file_name, p.name
    order by max(r.received_on), j.id
  `)
  return result.rows.map((r) => ({
    jobId: r.job_id,
    fileName: r.file_name,
    projectName: r.project_name,
    asAt: r.as_at,
    sales: r.sales,
  }))
}

async function personName(tx: DbOrTx, userId: string | null): Promise<string> {
  if (!userId) return 'Someone'
  const result = await tx.execute<{ name: string }>(
    sql`select name from users where id = ${userId}`,
  )
  return result.rows[0]?.name ?? 'Someone'
}

/** Who approved the post: the request's last approver, else the only owner who sent it. */
async function approverName(tx: DbOrTx, organizationId: string, round: RoundRow) {
  if (round.approvalRequestId) {
    const result = await tx.execute<{ name: string }>(sql`
      select member_name as name from approval_decisions
      where organization_id = ${organizationId} and request_id = ${round.approvalRequestId}
        and decision = 'approve'
      order by position desc limit 1
    `)
    if (result.rows[0]) return result.rows[0].name
  }
  return personName(tx, round.sentByUserId)
}

async function entryNumber(tx: DbOrTx, organizationId: string, entryId: string) {
  const result = await tx.execute<{ number: number }>(sql`
    select number from journal_entries where organization_id = ${organizationId} and id = ${entryId}
  `)
  return result.rows[0]?.number ?? 0
}

/** The round as the page reads it. */
export async function readRound(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  round: RoundRow,
): Promise<OpeningRound> {
  const org = ctx.organizationId
  const books = await booksFacts(tx, org, round.entityId)
  const startOn = round.startOn ?? books?.ledgerStartOn ?? null
  const typed = await typedRows(tx, org, round.id)
  const worked = await workedOutOf(tx, org, round, startOn)
  const totals = totalsOf([...typed.map(typedDraftLine), ...worked.lines])
  const latest = await latestRound(tx, org, round.entityId)
  const started = books?.startedAt != null
  return {
    id: round.id,
    entityId: round.entityId,
    round: round.round,
    status: round.status,
    version: round.version,
    startOn,
    typed: typed.map(toOpeningLine),
    workedOut: await workedOutSummary(tx, org, worked),
    totals: {
      debits: toMoneyString(totals.debits),
      credits: toMoneyString(totals.credits),
      difference: toMoneyString(totals.net.abs()),
    },
    balanced: totals.net.isZero(),
    sent:
      round.status !== 'draft' && round.sentAt
        ? {
            at: round.sentAt.toISOString(),
            by: await personName(tx, round.sentByUserId),
            requestId: round.approvalRequestId,
          }
        : null,
    cameBack:
      round.status === 'draft' && round.lastApprovalRequestId
        ? await cameBack(tx, org, round.lastApprovalRequestId, ctx.member.id)
        : null,
    posted:
      round.status === 'posted' && round.entryId && round.postedAt
        ? {
            entryId: round.entryId,
            number: journalRef(await entryNumber(tx, org, round.entryId)),
            at: round.postedAt.toISOString(),
            approvedBy: await approverName(tx, org, round),
          }
        : null,
    canAdjust:
      started &&
      books?.lockedThrough === null &&
      latest?.id === round.id &&
      round.status === 'posted' &&
      hasPermission(ctx.member.permissions, 'accounting', 'edit'),
    lateOpenings:
      round.round === 1 && round.status !== 'posted' && startOn
        ? await lateOpenings(tx, org, round.entityId, startOn)
        : [],
    ratesNotAtStart: round.status !== 'posted' && startOn ? ratesNotAtStart(typed, startOn) : [],
  }
}

/** Foreign typed lines whose rate is dated before the start (after it is refused). */
function ratesNotAtStart(typed: readonly TypedRow[], startOn: string) {
  return typed.flatMap((r) =>
    r.fx_rate_date && r.fx_rate_date < startOn
      ? [{ lineId: r.id, code: r.code, rateDate: r.fx_rate_date }]
      : [],
  )
}

async function cameBack(tx: DbOrTx, organizationId: string, requestId: string, viewer: string) {
  const back = await cameBackNote(tx, organizationId, requestId, viewer)
  return back ? { requestId, ...back } : null
}
