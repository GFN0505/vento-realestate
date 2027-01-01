import {
  type Currency,
  clearsLabel,
  collectionAccountLabel,
  Decimal,
  type FxRateSource,
  type JournalClears,
  journalRef,
  MATCH_NOT_NAIRA_MESSAGE,
  type ManualLineInput,
  moneyText,
  STATEMENT_MESSAGES,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import type { Books } from '../books'
import { offeredRate } from '../fx/offered'
import type { DraftLine, LineTarget } from '../lines'
import { resolveAccounts } from '../roles'
import { queuedOnSql, queueMoneyIn } from '../sources/receipt-debit'

// Clear with a journal (Finance slice 14 plan §2 rule 11, decision 0095, owner §13 Q1): a manual
// journal that names what it clears, a Paystack row in Unmatched money in or a bank statement line,
// and holds one fixed line for it, first:
//   - a Paystack row: Dr suspense (2290) for its amount, or Dr opening balance equity (3200) when
//     its money is inside the opening balances (queueMoneyIn, as slice 13's match decided);
//   - a statement credit: Dr the bank's own ledger account; a debit: Cr it.
// The person writes the other side, and the journal goes through *Post a manual journal* as any
// other. When it posts (its last approval), the row is `cleared` or the line matched `journal`, in
// the approving transaction; reversing the journal opens it again. One live journal (a draft, or
// waiting for approval) per row or line. Lock order: company posting lock → the draft → the row
// or line FOR UPDATE (Match and issue receipt takes sale → row, bank items line → books, so none
// crosses). Raw SQL on the two tables because the ledger imports no other module (decision 0056).

export type Target = {
  kind: JournalClears['kind']
  id: string
  entityId: string
  amount: string
  currency: Currency
  /** The day the money came in (a Paystack row: the day it was last put in the queue). */
  day: string
  open: boolean
  /** A statement line on or before the books' start: inside the opening bank balance. */
  beforeStart: boolean
  /** A statement line's bank account; null for a Paystack row. */
  bankAccountId: string | null
  /** Money out: the fixed line credits the bank. */
  debit: boolean
  label: string
  /** The bank's narration, or the Paystack payer: what the approver reads to know the money. */
  detail: string | null
}

type Ctx = Pick<ServiceContext, 'organizationId' | 'member'>

/** The member's companies over `alias`; null when they reach none (project-limited). */
function scopeOf(ctx: Ctx, alias: string): SQL | null {
  if (ctx.member.projectIds !== null) return null
  const ids = ctx.member.entityIds
  if (ids === null) return sql``
  if (ids.length === 0) return null
  return sql`and ${sql.raw(alias)}.entity_id in (${sql.join(
    ids.map((i) => sql`${i}::uuid`),
    sql`, `,
  )})`
}

type RowFacts = {
  id: string
  entity_id: string
  amount: string
  currency: string
  day: string
  open: boolean
  detail: string | null
}

async function unmatchedTarget(tx: DbOrTx, ctx: Ctx, id: string, lock: boolean) {
  const scope = scopeOf(ctx, 'u')
  if (scope === null) return null
  if (lock) {
    await tx.execute(sql`select u.id from unmatched_money u
      where u.organization_id = ${ctx.organizationId} and u.id = ${id} ${scope} for update`)
  }
  const r = await tx.execute<RowFacts>(sql`
    select u.id, u.entity_id, u.amount::text as amount, u.currency,
      ${queuedOnSql('u')}::text as day, (u.status::text = 'open') as open, u.payer as detail
    from unmatched_money u
    where u.organization_id = ${ctx.organizationId} and u.id = ${id} ${scope}`)
  const row = r.rows[0]
  if (!row) return null
  return {
    kind: 'unmatched',
    id: row.id,
    entityId: row.entity_id,
    amount: row.amount,
    currency: row.currency as Currency,
    day: row.day,
    open: row.open,
    beforeStart: false,
    bankAccountId: null,
    debit: false,
    detail: row.detail,
    label: clearsLabel('unmatched', {
      amount: row.amount,
      currency: row.currency as Currency,
      on: row.day,
    }),
  } satisfies Target
}

type LineFacts = RowFacts & {
  direction: 'credit' | 'debit'
  collection_account_id: string
  before_start: boolean
  bank_name: string
  account_name: string
  account_number: string | null
}

async function lineTarget(tx: DbOrTx, ctx: Ctx, id: string, lock: boolean) {
  const scope = scopeOf(ctx, 'l')
  if (scope === null) return null
  const r = await tx.execute<LineFacts>(sql`
    select l.id, l.entity_id, l.amount::text as amount, l.currency, l.line_on::text as day,
      (l.match is null) as open, l.direction::text as direction, l.collection_account_id,
      coalesce(l.line_on <= b.ledger_start_on, false) as before_start, a.bank_name,
      a.account_name, a.account_number, l.narration as detail
    from bank_statement_lines l
    join collection_accounts a on a.organization_id = l.organization_id
      and a.id = l.collection_account_id
    left join books_settings b on b.organization_id = l.organization_id
      and b.entity_id = l.entity_id
    where l.organization_id = ${ctx.organizationId} and l.id = ${id} ${scope}
    ${lock ? sql`for update of l` : sql``}`)
  const row = r.rows[0]
  if (!row) return null
  const account = collectionAccountLabel({
    kind: 'bank',
    bankName: row.bank_name,
    accountName: row.account_name,
    accountNumber: row.account_number,
  })
  const currency = row.currency as Currency
  return {
    kind: 'statement_line',
    id: row.id,
    entityId: row.entity_id,
    amount: row.amount,
    currency,
    day: row.day,
    open: row.open,
    beforeStart: row.before_start,
    bankAccountId: row.collection_account_id,
    debit: row.direction === 'debit',
    detail: row.detail,
    label: clearsLabel('statement_line', { amount: row.amount, currency, on: row.day, account }),
  } satisfies Target
}

/** The target in the member's companies (FOR UPDATE with `lock`), or null outside them. */
export async function readTarget(
  tx: DbOrTx,
  ctx: Ctx,
  t: Pick<JournalClears, 'kind' | 'id'>,
  options: { lock: boolean },
): Promise<Target | null> {
  return t.kind === 'unmatched'
    ? unmatchedTarget(tx, ctx, t.id, options.lock)
    : lineTarget(tx, ctx, t.id, options.lock)
}

/** A draft's stored target, or null. */
export function storedTarget(d: {
  clearsUnmatchedMoneyId: string | null
  clearsStatementLineId: string | null
}): Pick<JournalClears, 'kind' | 'id'> | null {
  if (d.clearsUnmatchedMoneyId) return { kind: 'unmatched', id: d.clearsUnmatchedMoneyId }
  if (d.clearsStatementLineId) return { kind: 'statement_line', id: d.clearsStatementLineId }
  return null
}

const COLUMN = {
  unmatched: sql.raw('clears_unmatched_money_id'),
  statement_line: sql.raw('clears_statement_line_id'),
} as const

export type LiveClearing = { draftId: string; waiting: boolean; by: string }

/** The live journal (a draft, or sent for approval) that clears the target, or null. */
export async function liveClearing(
  tx: DbOrTx,
  organizationId: string,
  t: Pick<JournalClears, 'kind' | 'id'>,
): Promise<LiveClearing | null> {
  const r = await tx.execute<{ id: string; status: string; by: string }>(sql`
    select d.id, d.status::text as status, u.name as by from journal_drafts d
    join users u on u.id = d.created_by_user_id
    where d.organization_id = ${organizationId} and d.${COLUMN[t.kind]} = ${t.id}
      and d.status in ('draft', 'sent')
    limit 1`)
  const row = r.rows[0]
  return row ? { draftId: row.id, waiting: row.status === 'sent', by: row.by } : null
}

/** Refused unless another journal clears the target already (a replay of this one is fine). */
export async function assertNoOtherClearing(
  tx: DbOrTx,
  organizationId: string,
  t: Pick<JournalClears, 'kind' | 'id'>,
  draftId: string | null,
): Promise<void> {
  const live = await liveClearing(tx, organizationId, t)
  if (!live || live.draftId === draftId) return
  throw live.waiting
    ? conflict('clearing_waiting', STATEMENT_MESSAGES.clearing_waiting(live.by))
    : conflict('clearing_drafted', STATEMENT_MESSAGES.clearing_drafted(live.by))
}

/** What may be cleared: open, naira for a Paystack row, after the books' start for a line. */
export function assertClearable(t: Target): void {
  if (!t.open) throw conflict('clears_not_open', STATEMENT_MESSAGES.clears_not_open)
  if (t.kind === 'unmatched' && t.currency !== 'NGN') {
    throw conflict('currency_not_ngn', MATCH_NOT_NAIRA_MESSAGE)
  }
  if (t.beforeStart) throw conflict('line_before_start', STATEMENT_MESSAGES.line_before_start)
}

/** The journal's date: on or after the day the money came in (suspense is never drawn early). */
export function assertClearingDate(t: Target, entryOn: string): void {
  if (entryOn < t.day) {
    throw badRequest('clearing_before', STATEMENT_MESSAGES.clearing_before(t.day), {
      field: 'date',
    })
  }
}

/** A line only to find the account a target posts to (resolveAccounts reads the target). */
const probe = (target: LineTarget, amount: string): DraftLine => ({
  target,
  side: 'debit',
  ngn: amount,
  currency: 'NGN',
  amount,
  fx: null,
  dims: {},
})

/** The fixed line's account and side: suspense or opening equity, or the bank's own account. */
export async function clearingAccount(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'user'>,
  t: Target,
  books: Books,
): Promise<{ accountId: string; side: 'debit' | 'credit' }> {
  const actor = { organizationId: ctx.organizationId, userId: ctx.user.id, name: ctx.user.name }
  let target: LineTarget
  if (t.kind === 'unmatched') {
    const sits = await queueMoneyIn(tx, ctx.organizationId, t.id, books)
    target = { role: sits === 'suspense' ? 'suspense' : 'opening_balance_equity' }
  } else {
    if (!t.bankAccountId) throw new Error('clears: a statement line names its bank account')
    target = { bank: t.bankAccountId }
  }
  const [accountId] = await resolveAccounts(tx, actor, [probe(target, t.amount)])
  if (!accountId) throw new Error('clears: no ledger account for the target')
  return { accountId, side: t.kind === 'statement_line' && t.debit ? 'credit' : 'debit' }
}

/**
 * The fixed clearing line, as the sheet would send it. A foreign statement line posts at the rate
 * typed with it, else the rate offered for the line's own day (IAS 21: the transaction date, as
 * Record bank item does), whatever the journal's date.
 */
export async function clearingLine(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'user'>,
  t: Target,
  books: Books,
  fx: ManualLineInput['fx'] | undefined,
): Promise<ManualLineInput> {
  const { accountId, side } = await clearingAccount(tx, ctx, t, books)
  if (t.currency === 'NGN') return { accountId, side, amount: t.amount }
  const rate = fx ?? (await offeredFx(tx, ctx.organizationId, t.currency, t.day))
  return { accountId, side, amount: t.amount, fx: rate }
}

/** The rate a saved clearing draft's fixed line holds, if foreign. */
export async function storedClearingFx(
  tx: DbOrTx,
  organizationId: string,
  draftId: string,
): Promise<ManualLineInput['fx'] | undefined> {
  const r = await tx.execute<{
    rate: string | null
    source: FxRateSource | null
    date: string | null
  }>(sql`
    select fx_rate::text as rate, fx_rate_source::text as source, fx_rate_date::text as date
    from journal_draft_lines
    where organization_id = ${organizationId} and draft_id = ${draftId} and position = 1`)
  const l = r.rows[0]
  return l?.rate && l.source && l.date
    ? { rate: l.rate, source: l.source, date: l.date }
    : undefined
}

async function offeredFx(tx: DbOrTx, organizationId: string, currency: string, on: string) {
  const offered = await offeredRate(tx, organizationId, currency, on, { lock: 'share' })
  if (!offered) {
    throw conflict('fx_rate_missing', STATEMENT_MESSAGES.fx_rate_missing(currency, on), {
      field: 'rate',
    })
  }
  return { rate: offered.rate, source: offered.source, date: offered.date }
}

/** Whether a stored first line is still the clearing line the target needs. */
export function sameLine(
  stored: { account_id: string; debit: string; currency_amount: string } | undefined,
  expected: { accountId: string; side: 'debit' | 'credit'; amount: string },
): boolean {
  if (!stored) return false
  const side = new Decimal(stored.debit).gt(0) ? 'debit' : 'credit'
  return (
    stored.account_id === expected.accountId &&
    side === expected.side &&
    new Decimal(stored.currency_amount).abs().eq(expected.amount)
  )
}

type Actor = { userId: string; name: string }

/** After the journal posts: the row `cleared`, or the line matched `journal`, audited. */
export async function markCleared(
  tx: DbOrTx,
  organizationId: string,
  t: Target,
  o: { draftId: string; entryId: string; number: number; entryOn: string; actor: Actor },
): Promise<void> {
  const journal = journalRef(o.number)
  if (t.kind === 'unmatched') {
    const cleared = await tx.execute<{
      id: string
    }>(sql`update unmatched_money set status = 'cleared',
        cleared_draft_id = ${o.draftId}, cleared_by_user_id = ${o.actor.userId},
        cleared_at = now(), updated_at = now()
      where organization_id = ${organizationId} and id = ${t.id} and status = 'open'
      returning id`)
    if (!cleared.rows[0]) throw new Error('clears: the row was not open under its lock')
    await recordAudit(tx, {
      organizationId,
      action: 'finance.unmatched.cleared',
      actor: o.actor,
      target: { type: 'unmatched_money', id: t.id, label: moneyText(t.amount, t.currency) },
      before: { status: 'open' },
      after: { status: 'cleared', journal },
      metadata: { entityId: t.entityId, draftId: o.draftId, entryId: o.entryId, amount: t.amount },
    })
    return
  }
  const r = await tx.execute<{ statement_id: string }>(sql`update bank_statement_lines
      set match = 'journal', journal_draft_id = ${o.draftId}, posted_on = ${o.entryOn}::date,
        matched_by_user_id = ${o.actor.userId}, matched_at = now(), updated_at = now()
      where organization_id = ${organizationId} and id = ${t.id} and match is null
      returning statement_id`)
  const statementId = r.rows[0]?.statement_id
  if (!statementId) throw new Error('clears: the line was not open under its lock')
  await recordAudit(tx, {
    organizationId,
    action: 'finance.bank_statement.line_matched',
    actor: o.actor,
    target: { type: 'bank_statement', id: statementId, label: t.label },
    after: { match: 'journal', journal },
    // Ids and amounts only: never the narration (NDPA).
    metadata: {
      lineId: t.id,
      entityId: t.entityId,
      draftId: o.draftId,
      entryId: o.entryId,
      amount: t.amount,
      currency: t.currency,
    },
  })
}

/**
 * After a clearing journal's reversal posts: the row or line it cleared is open again, in the same
 * transaction (decision 0095). A line reads "JE-0263, which cleared this line, was reversed" on
 * Check (money in) and is never Exact again; a debit goes back to Debits.
 */
export async function reopenCleared(
  tx: DbOrTx,
  organizationId: string,
  o: { draftId: string; number: number; actor: Actor },
): Promise<void> {
  const journal = journalRef(o.number)
  const rows = await tx.execute<{ id: string; entity_id: string; amount: string }>(sql`
    update unmatched_money set status = 'open', cleared_draft_id = null,
      cleared_by_user_id = null, cleared_at = null, updated_at = now()
    where organization_id = ${organizationId} and cleared_draft_id = ${o.draftId}
      and status = 'cleared'
    returning id, entity_id, amount::text as amount`)
  for (const u of rows.rows) {
    await recordAudit(tx, {
      organizationId,
      action: 'finance.unmatched.reopened',
      actor: o.actor,
      target: { type: 'unmatched_money', id: u.id, label: moneyText(u.amount, 'NGN') },
      before: { status: 'cleared' },
      after: { status: 'open' },
      metadata: { entityId: u.entity_id, draftId: o.draftId, reversedJournal: journal },
    })
  }
  const note = `${journal}, which cleared this line, was reversed. Match it again.`
  const lines = await tx.execute<{
    id: string
    statement_id: string
    entity_id: string
    amount: string
    currency: string
  }>(sql`
    update bank_statement_lines set match = null, journal_draft_id = null, posted_on = null,
      matched_by_user_id = null, matched_at = null, reopened_at = now(),
      proposal = case when direction = 'credit' and proposal <> 'before_start'
        then 'check'::bank_line_proposal else proposal end,
      proposal_note = case when direction = 'credit' and proposal <> 'before_start'
        then ${note.slice(0, 200)} else proposal_note end,
      proposed_receipt_id = case when direction = 'credit' then null else proposed_receipt_id end,
      proposed_settlement_id = case when direction = 'credit' then null
        else proposed_settlement_id end,
      proposed_subscription_id = case when direction = 'credit' then null
        else proposed_subscription_id end,
      candidate_ids = case when direction = 'credit' then '{}'::uuid[] else candidate_ids end,
      proposed_at = clock_timestamp(), updated_at = now()
    where organization_id = ${organizationId} and journal_draft_id = ${o.draftId}
      and match = 'journal'
    returning id, statement_id, entity_id, amount::text as amount, currency`)
  for (const l of lines.rows) {
    await recordAudit(tx, {
      organizationId,
      action: 'finance.bank_statement.line_reopened',
      actor: o.actor,
      target: { type: 'bank_statement', id: l.statement_id, label: journal },
      before: { match: 'journal' },
      after: { match: null },
      metadata: {
        lineId: l.id,
        entityId: l.entity_id,
        draftId: o.draftId,
        amount: l.amount,
        currency: l.currency,
      },
    })
  }
}

/** The target, or NOT_FOUND (outside scope, another company, or the feature off). */
export async function targetFor(
  tx: DbOrTx,
  ctx: Ctx & Pick<ServiceContext, 'features'>,
  t: Pick<JournalClears, 'kind' | 'id'>,
  companyId: string,
): Promise<Target> {
  const feature = t.kind === 'unmatched' ? 'finance.paystack' : 'finance.bank_import'
  if (!ctx.features.has(feature)) throw notFound()
  const found = await readTarget(tx, ctx, t, { lock: true })
  if (!found || found.entityId !== companyId) throw notFound()
  return found
}
