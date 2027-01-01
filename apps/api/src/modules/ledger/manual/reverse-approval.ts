import {
  type ApprovalChange,
  Decimal,
  dueDateText,
  hasPermission,
  journalRef,
  journalReversedNotice,
  moreLinesText,
  REVERSAL_CHANGED_MESSAGE,
  reversalDrafterExcluded,
  reversalEditorExcluded,
  reversalSenderExcluded,
  reverseJournalTitle,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import { approvalMetadata, type ExecuteMeta, type ExecuteResult } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import type { ApprovalExclusion } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { holdBooks } from '../books'
import { postPrepared } from '../post'
import { reopenCleared } from './clears'
import { balancedText, type DescribedLine, LINES_SHOWN, lineChange } from './describe'
import type { ReversePayload } from './keys'
import {
  archivedCounterparty,
  entryForApproval,
  entryHead,
  mirroredLines,
  type ReversalEntry,
  reversalRefusal,
} from './reverse-checks'

// The reverse kind of `finance.journal.post` (Finance slice 5 plan §5 "The plug-in", "Reverse";
// decision 0074): what approvers see, who can't approve, and the last approval's execute, which
// runs in the approving transaction as the requester:
//   1. The requester still qualifies: the company in their scope, not limited to projects, and
//      the company live. Otherwise StaleError and the engine expires the request.
//   2. The company's posting lock (shared), then the request's checks again (reverse-checks.ts),
//      each refusal's words as the stale note, Accounting approve for a control line included;
//      and each other company a line names still live, as post checks.
//   3. postPrepared under (manual_journal, draft id, reversed): the key's lock, the books FOR
//      SHARE, the closed date, the company's next JE number, the mirror and its link. The
//      database checks the mirror line for line at commit, and that it is the only reversal.
//   4. Audited with the approvers; the approver's toast reads "JE-0240 reverses JE-0231".
//   5. (Finance slice 14, decision 0095) the Paystack row or statement line the journal cleared is
//      open again, in the same transaction.
// A waiting reversal holds nothing: the entry is untouched until the mirror posts.

const stale = (note: string) => new StaleError(note, { note })

/** The entry's lines as the reversal posts them (sides swapped), in the approval's words. */
async function reversedLines(tx: DbOrTx, organizationId: string, entryId: string) {
  const result = await tx.execute<DescribedLine>(sql`
    select a.code, a.name as account_name, l.credit::text as debit, l.debit::text as credit,
      l.currency, (-l.currency_amount)::text as currency_amount, l.fx_rate::text,
      l.fx_rate_source, l.fx_rate_date::text, p.name as project_name, oe.name as other_company,
      l.memo
    from journal_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    left join projects p on p.organization_id = l.organization_id and p.id = l.project_id
    left join entities oe on oe.organization_id = l.organization_id
      and oe.id = l.counterparty_entity_id
    where l.organization_id = ${organizationId} and l.entry_id = ${entryId}
    order by l.position
  `)
  return result.rows
}

export async function describeReverse(tx: DbOrTx, ctx: ServiceContext, p: ReversePayload) {
  const e = await entryForApproval(tx, ctx, p.entryId)
  if (!e) throw notFound()
  const number = journalRef(e.number)
  const lines = await reversedLines(tx, ctx.organizationId, e.id)
  const changes: ApprovalChange[] = [
    { field: 'Company', before: null, after: e.company_name },
    { field: 'Journal', before: null, after: `${number} of ${dueDateText(e.entry_date)}` },
    { field: 'Reversal date', before: null, after: dueDateText(p.on) },
    { field: 'Description', before: null, after: e.description },
    ...lines.slice(0, LINES_SHOWN).map(lineChange),
  ]
  if (lines.length > LINES_SHOWN) {
    changes.push({ field: 'Lines', before: null, after: moreLinesText(lines.length - LINES_SHOWN) })
  }
  changes.push({ field: 'Balanced', before: null, after: balancedText(lines) })
  changes.push({ field: 'Reason', before: null, after: p.reason })
  const total = new Decimal(e.total_debits).toFixed(2)
  return {
    entityId: e.entity_id,
    summary: {
      title: reverseJournalTitle(number, e.description),
      recordLabel: e.company_name,
      recordLink: `/finance/accounting/journals/${e.id}?entity=${e.entity_id}`,
      amount: { value: total, currency: 'NGN' as const, ngnValue: total },
      changes,
      actionLabel: 'Approve reversal',
    },
  }
}

/**
 * The requester is excluded by the engine. So is everyone who wrote the journal: its drafter, its
 * sender and anyone who changed it before it was sent (owner Q8: nobody approves the undoing of
 * a journal they wrote), each with their own reason.
 */
export async function excludedFromReverse(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ReversePayload,
): Promise<ApprovalExclusion[]> {
  const e = await entryForApproval(tx, ctx, p.entryId)
  if (!e) return []
  const number = journalRef(e.number)
  const out: ApprovalExclusion[] = []
  const add = (userId: string | null, reason: string) => {
    if (userId && !out.some((x) => x.userId === userId)) out.push({ userId, reason })
  }
  add(e.drafted_by_user_id, reversalDrafterExcluded(number))
  add(e.sent_by_user_id, reversalSenderExcluded(number))
  for (const userId of e.editor_user_ids ?? []) add(userId, reversalEditorExcluded(number))
  return out
}

/** "Reversal of JE-0231: Prepaid site insurance", within the entry's 200 characters. */
export function reversalDescription(e: Pick<ReversalEntry, 'number' | 'description'>): string {
  const text = `Reversal of ${journalRef(e.number)}: ${e.description}`
  return text.length <= 200 ? text : `${text.slice(0, 199)}…`
}

/** Posts the reversal. See the steps above. */
export async function executeReverse(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ReversePayload,
  meta: ExecuteMeta,
): Promise<ExecuteResult> {
  const org = ctx.organizationId
  const e = await entryHead(tx, org, p.entryId)
  const limit = ctx.member.entityIds
  const outOfScope = limit !== null && e !== null && !limit.includes(e.entity_id)
  if (!e || e.company_archived || outOfScope || ctx.member.projectIds !== null) {
    throw stale(REVERSAL_CHANGED_MESSAGE)
  }
  await holdBooks(tx, org, e.entity_id)
  const refusal = await reversalRefusal(tx, org, e, p.on, {
    waiting: false,
    canApprove: hasPermission(ctx.member.permissions, 'accounting', 'approve'),
  })
  if (refusal) throw stale(refusal.message)
  if (await archivedCounterparty(tx, org, e.id)) throw stale(REVERSAL_CHANGED_MESSAGE)
  const { lines } = await mirroredLines(tx, org, e.id)
  const actor = { organizationId: org, ...actorOf(ctx) }
  const posted = await postPrepared(tx, actor, {
    key: { source: 'manual_journal', id: e.source_id, event: 'reversed' },
    entryDate: p.on,
    description: reversalDescription(e),
    reason: p.reason,
    approvalRequestId: meta.approvalRequestId,
    reversesEntryId: e.id,
    lines,
  })
  // reversalRefusal found no reversal under the company lock, so `already` can't happen here;
  // were it to, nothing was written and the request ends as stale.
  if (posted.outcome !== 'posted') throw stale(REVERSAL_CHANGED_MESSAGE)
  // Slice 14 (decision 0095): what the journal cleared is open again.
  await reopenCleared(tx, org, {
    draftId: e.source_id,
    number: e.number,
    actor: actorOf(ctx),
  })
  const number = journalRef(posted.number)
  const original = journalRef(e.number)
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.journal.reversed',
    actor: actorOf(ctx),
    target: { type: 'journal_entry', id: e.id, label: `${original} · ${e.description}` },
    metadata: {
      entityId: e.entity_id,
      draftId: e.source_id,
      entryId: posted.entryId,
      number,
      reverses: original,
      entryOn: p.on,
      reason: p.reason,
      totalDebits: new Decimal(e.total_debits).toFixed(2),
      lines: lines.length,
      ...approvalMetadata(meta),
    },
  })
  const notice = journalReversedNotice(number, original)
  // The engine's own "… approved" gives way to this (approvals/after-commit.ts).
  return { notice, emails: [], afterCommit: async () => ({ notice }) }
}
