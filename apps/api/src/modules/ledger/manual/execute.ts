import {
  Decimal,
  type FxRateSource,
  hasPermission,
  JOURNAL_CHANGED_MESSAGE,
  journalAccountOffMessage,
  journalControlLostMessage,
  journalPostedNotice,
  journalRef,
  pickDimensionThenSendMessage,
  STATEMENT_MESSAGES,
  toMoneyString,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import {
  approvalMetadata,
  type ExecuteMeta,
  type ExecuteResult,
  type Released,
} from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { journalDrafts } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { missingDimension, unusableAccount } from '../accounts-usable'
import { type Books, booksClosedError, closedFor, holdBooks, readBooks } from '../books'
import type { DraftLine } from '../lines'
import { postPrepared } from '../post'
import {
  clearingAccount,
  markCleared,
  readTarget,
  sameLine,
  storedTarget,
  type Target,
} from './clears'
import { lockDraft, totalsOf } from './draft'
import type { PostPayload } from './keys'

// The last approval of a manual journal (Finance slice 5 plan §5 "Execute", decision 0074), in
// the approving transaction, as the maker (whoever sent it):
//   1. The maker still qualifies: the company in their scope, not limited to projects, and the
//      company live. Otherwise StaleError and the engine expires the request.
//   2. The company's posting lock (shared), then the draft FOR UPDATE: sent, at the version
//      asked about, its lines still adding to the total that was sent.
//   3. Re-checked, each a StaleError with its own words: the books started and the date open
//      (the lock's words reach here through booksClosedError, so slice 6 changes nothing); every
//      account still on and not archived, with every detail it requires now; Accounting approve
//      for a control line; each other company still live. A line's project can't have moved
//      company: the draft line's composite key holds it to this company's.
//   4. postPrepared under (manual_journal, draft id, posted): the key and company locks, the
//      books FOR SHARE, the closed date, the company's next JE number, the entry and its link.
//   5. The draft posted; audited with the approvers. The approver's toast names the JE.
//   6. (Finance slice 14, decision 0095) a clearing journal re-checks its target FOR UPDATE before
//      posting (open, not dated before the money came in, the first line still its fixed line)
//      and marks it cleared after, in the same transaction.
// `releaseDraft` hands a sent draft back as a draft when its request ends without posting.

const stale = (note: string) => new StaleError(note, { note })

type Head = { entity_id: string; company_name: string; archived: boolean }

async function draftCompany(tx: DbOrTx, organizationId: string, draftId: string) {
  const result = await tx.execute<Head>(sql`
    select d.entity_id, e.name as company_name, e.archived_at is not null as archived
    from journal_drafts d
    join entities e on e.organization_id = d.organization_id and e.id = d.entity_id
    where d.organization_id = ${organizationId} and d.id = ${draftId}
  `)
  return result.rows[0] ?? null
}

type PostRow = {
  account_id: string
  code: string
  account_name: string
  control: boolean
  collection_account_id: string | null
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

async function postRows(tx: DbOrTx, organizationId: string, draftId: string) {
  const result = await tx.execute<PostRow>(sql`
    select l.account_id, a.code, a.name as account_name,
      (a.is_control or coalesce(p.is_control, false)) as control, a.collection_account_id,
      l.debit::text, l.credit::text, l.currency, l.currency_amount::text, l.fx_rate::text,
      l.fx_rate_source, l.fx_rate_date::text, l.project_id, l.counterparty_entity_id, l.memo
    from journal_draft_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    left join ledger_accounts p on p.organization_id = a.organization_id and p.id = a.parent_id
    where l.organization_id = ${organizationId} and l.draft_id = ${draftId}
    order by l.position
  `)
  return result.rows
}

/** A stored line as the entry posts it: its own account; a bank account's own names its bank. */
export function toDraftLine(r: PostRow): DraftLine {
  const debit = new Decimal(r.debit).gt(0)
  return {
    target: { accountId: r.account_id },
    side: debit ? 'debit' : 'credit',
    ngn: toMoneyString(debit ? r.debit : r.credit),
    currency: r.currency,
    amount: toMoneyString(new Decimal(r.currency_amount).abs()),
    fx:
      r.fx_rate && r.fx_rate_source && r.fx_rate_date
        ? { rate: r.fx_rate, source: r.fx_rate_source, date: r.fx_rate_date }
        : null,
    dims: {
      projectId: r.project_id,
      counterpartyEntityId: r.counterparty_entity_id,
      collectionAccountId: r.collection_account_id,
    },
    memo: r.memo,
  }
}

/** Any other company a line names that has been archived since. */
async function archivedCounterparty(tx: DbOrTx, organizationId: string, ids: string[]) {
  if (ids.length === 0) return false
  const result = await tx.execute(sql`
    select 1 from entities where organization_id = ${organizationId}
      and archived_at is not null
      and id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
    limit 1
  `)
  return result.rows.length > 0
}

/**
 * A clearing journal's target (slice 14, decision 0095), FOR UPDATE after the draft: still open,
 * dated no earlier than the money came in, and the first line still the one it needs (a Paystack
 * row's money may have moved into or out of the opening balances). Otherwise StaleError.
 */
async function clearsStill(
  tx: DbOrTx,
  ctx: ServiceContext,
  draft: NonNullable<Awaited<ReturnType<typeof lockDraft>>>,
  rows: readonly PostRow[],
  books: Books,
): Promise<Target | null> {
  const t = storedTarget(draft)
  if (!t) return null
  const found = await readTarget(tx, ctx, t, { lock: true })
  if (!found || !found.open || found.beforeStart) {
    throw stale(STATEMENT_MESSAGES.clears_not_open)
  }
  if (draft.entryOn < found.day) throw stale(STATEMENT_MESSAGES.clearing_before(found.day))
  const expected = await clearingAccount(tx, ctx, found, books)
  if (!sameLine(rows[0], { ...expected, amount: found.amount })) {
    throw stale(STATEMENT_MESSAGES.clears_line_changed)
  }
  return found
}

/** Posts the journal. See the steps above. */
export async function executePost(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: PostPayload,
  meta: ExecuteMeta,
): Promise<ExecuteResult> {
  const org = ctx.organizationId
  const head = await draftCompany(tx, org, p.draftId)
  const limit = ctx.member.entityIds
  const outOfScope = limit !== null && head !== null && !limit.includes(head.entity_id)
  if (!head || head.archived || outOfScope || ctx.member.projectIds !== null) {
    throw stale(JOURNAL_CHANGED_MESSAGE)
  }
  const company = { id: head.entity_id, name: head.company_name }
  await holdBooks(tx, org, company.id)
  const draft = await lockDraft(tx, org, p.draftId)
  if (draft?.status !== 'sent' || draft.version !== p.version) {
    throw stale(JOURNAL_CHANGED_MESSAGE)
  }
  const rows = await postRows(tx, org, draft.id)
  const totals = totalsOf(rows)
  if (rows.length < 2 || !totals.net.isZero() || !totals.debits.eq(draft.totalDebits)) {
    throw stale(JOURNAL_CHANGED_MESSAGE)
  }
  const books = await readBooks(tx, org, company.id)
  if (!books?.startedAt) throw stale(JOURNAL_CHANGED_MESSAGE)
  const closed = closedFor(books, draft.entryOn)
  if (closed) throw stale(booksClosedError(books, closed, draft.entryOn).message)
  const accounts = rows.map((r) => r.account_id)
  const off = await unusableAccount(tx, org, company.id, accounts)
  if (off) throw stale(journalAccountOffMessage(`${off.code} ${off.name}`, company.name))
  const lines = rows.map(toDraftLine)
  const missing = await missingDimension(tx, org, lines, accounts)
  if (missing) {
    throw stale(pickDimensionThenSendMessage(`${missing.code} ${missing.name}`, missing.dimension))
  }
  const control = rows.find((r) => r.control)
  if (control && !hasPermission(ctx.member.permissions, 'accounting', 'approve')) {
    throw stale(journalControlLostMessage(control.account_name))
  }
  const others = [...new Set(rows.flatMap((r) => r.counterparty_entity_id ?? []))]
  if (await archivedCounterparty(tx, org, others)) throw stale(JOURNAL_CHANGED_MESSAGE)
  const clears = await clearsStill(tx, ctx, draft, rows, books)
  const actor = { organizationId: org, ...actorOf(ctx) }
  const posted = await postPrepared(tx, actor, {
    key: { source: 'manual_journal', id: draft.id, event: 'posted' },
    entryDate: draft.entryOn,
    description: draft.description,
    reason: draft.reason,
    approvalRequestId: meta.approvalRequestId,
    reversesEntryId: null,
    lines,
  })
  if (posted.outcome !== 'posted') throw stale(JOURNAL_CHANGED_MESSAGE)
  await tx
    .update(journalDrafts)
    .set({
      status: 'posted',
      entryId: posted.entryId,
      postedAt: sql`now()`,
      version: sql`${journalDrafts.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(journalDrafts.organizationId, org), eq(journalDrafts.id, draft.id)))
  if (clears) {
    await markCleared(tx, org, clears, {
      draftId: draft.id,
      entryId: posted.entryId,
      number: posted.number,
      entryOn: draft.entryOn,
      actor: actorOf(ctx),
    })
  }
  const number = journalRef(posted.number)
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.journal.posted',
    actor: actorOf(ctx),
    target: { type: 'journal_draft', id: draft.id, label: draft.description },
    metadata: {
      entityId: company.id,
      entryId: posted.entryId,
      number,
      entryOn: draft.entryOn,
      totalDebits: draft.totalDebits,
      lines: rows.length,
      accounts: rows.map((r) => r.code),
      ...approvalMetadata(meta),
    },
  })
  const notice = journalPostedNotice(number, company.name)
  // The engine's own "… approved" gives way to this (approvals/after-commit.ts).
  return { notice, emails: [], afterCommit: async () => ({ notice }) }
}

/**
 * The request ended without posting (rejected, expired, cancelled, or its maker left): the draft
 * is a draft again with its lines kept and the request it came back from noted. Same lock order
 * as save and execute. A draft already moved on (posted, or sent again) is left alone.
 */
export async function releaseDraft(
  tx: DbOrTx,
  organizationId: string,
  p: PostPayload,
  ended: Released,
): Promise<void> {
  const head = await draftCompany(tx, organizationId, p.draftId)
  if (!head) return
  await holdBooks(tx, organizationId, head.entity_id)
  const draft = await lockDraft(tx, organizationId, p.draftId)
  if (draft?.status !== 'sent') return
  if (draft.approvalRequestId && draft.approvalRequestId !== ended.requestId) return
  await tx
    .update(journalDrafts)
    .set({
      status: 'draft',
      sentAt: null,
      sentByUserId: null,
      approvalRequestId: null,
      lastApprovalRequestId: ended.requestId,
      version: sql`${journalDrafts.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(journalDrafts.organizationId, organizationId), eq(journalDrafts.id, draft.id)))
}
