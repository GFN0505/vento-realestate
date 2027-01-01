import {
  type ApprovalChange,
  Decimal,
  dueDateText,
  JOURNAL_DRAFTER_EXCLUDED,
  JOURNAL_EDITOR_EXCLUDED,
  JOURNAL_SENDER_EXCLUDED,
  moreLinesText,
  postJournalTitle,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { ApprovalPlugin, Released } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import type { ApprovalExclusion } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { readTarget, storedTarget } from './clears'
import { balancedText, type DescribedLine, LINES_SHOWN, lineChange } from './describe'
import { executePost, releaseDraft } from './execute'
import {
  DRAFT_TARGET,
  ENTRY_TARGET,
  JOURNAL_ACTION,
  type JournalPayload,
  journalPayload,
  type PostPayload,
} from './keys'
import { describeReverse, excludedFromReverse, executeReverse } from './reverse-approval'
import { entryForApproval } from './reverse-checks'
import { inScope } from './scope'

// `finance.journal.post` (Finance slice 5 plan §5 "The plug-in", §6; decision 0074): one action
// for posting a manual journal and for reversing one, told apart by the payload's `kind`, so one
// rule (Finance or Owner by default; refused with no rule and with nobody else to approve)
// governs both. Each kind has its subject (one pending request per draft, and per entry), what
// approvers see, who can't approve, and its execute: `post` here and in execute.ts, `reverse` in
// reverse-approval.ts.

export {
  DRAFT_TARGET,
  ENTRY_TARGET,
  JOURNAL_ACTION,
  type JournalPayload,
  journalPayload,
  type PostPayload,
  postPayload,
} from './keys'

type DraftForApproval = {
  id: string
  entity_id: string
  company_name: string
  status: string
  entry_on: string
  description: string
  reason: string | null
  total_debits: string
  created_by_user_id: string
  sent_by_user_id: string | null
  editor_user_ids: string[]
  clears_unmatched_money_id: string | null
  clears_statement_line_id: string | null
}

/** The draft in the caller's companies; null outside them or the organization. */
export async function draftForApproval(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  draftId: string,
): Promise<DraftForApproval | null> {
  const result = await tx.execute<DraftForApproval>(sql`
    select d.id, d.entity_id, e.name as company_name, d.status::text as status,
      d.entry_on::text as entry_on, d.description, d.reason, d.total_debits::text,
      d.created_by_user_id, d.sent_by_user_id, d.editor_user_ids::text[] as editor_user_ids,
      d.clears_unmatched_money_id, d.clears_statement_line_id
    from journal_drafts d
    join entities e on e.organization_id = d.organization_id and e.id = d.entity_id
    where d.organization_id = ${ctx.organizationId} and d.id = ${draftId}
      and ${inScope(ctx.member)}
  `)
  return result.rows[0] ?? null
}

async function describedLines(tx: DbOrTx, organizationId: string, draftId: string) {
  const result = await tx.execute<DescribedLine>(sql`
    select a.code, a.name as account_name, l.debit::text, l.credit::text, l.currency,
      l.currency_amount::text, l.fx_rate::text, l.fx_rate_source, l.fx_rate_date::text,
      p.name as project_name, oe.name as other_company, l.memo
    from journal_draft_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    left join projects p on p.organization_id = l.organization_id and p.id = l.project_id
    left join entities oe on oe.organization_id = l.organization_id
      and oe.id = l.counterparty_entity_id
    where l.organization_id = ${organizationId} and l.draft_id = ${draftId}
    order by l.position
  `)
  return result.rows
}

/**
 * A clearing journal (slice 14): the money it clears, so the approver knows what it is ("Clears ·
 * Wema Bank ··6789 · ₦2,350.00 · 2 Jan 2027", then the bank's narration or the payer).
 */
async function clearsChanges(
  tx: DbOrTx,
  ctx: ServiceContext,
  d: DraftForApproval,
): Promise<ApprovalChange[]> {
  const t = storedTarget({
    clearsUnmatchedMoneyId: d.clears_unmatched_money_id,
    clearsStatementLineId: d.clears_statement_line_id,
  })
  if (!t) return []
  const found = await readTarget(tx, ctx, t, { lock: false })
  if (!found) return []
  const out: ApprovalChange[] = [{ field: 'Clears', before: null, after: found.label }]
  if (found.detail) {
    out.push({
      field: t.kind === 'unmatched' ? 'Payer' : 'Narration',
      before: null,
      after: found.detail,
    })
  }
  return out
}

async function describePost(tx: DbOrTx, ctx: ServiceContext, p: PostPayload) {
  const d = await draftForApproval(tx, ctx, p.draftId)
  if (!d) throw notFound()
  const lines = await describedLines(tx, ctx.organizationId, d.id)
  const changes: ApprovalChange[] = [
    { field: 'Company', before: null, after: d.company_name },
    { field: 'Date', before: null, after: dueDateText(d.entry_on) },
    { field: 'Description', before: null, after: d.description },
    ...(await clearsChanges(tx, ctx, d)),
    ...lines.slice(0, LINES_SHOWN).map(lineChange),
  ]
  if (lines.length > LINES_SHOWN) {
    changes.push({ field: 'Lines', before: null, after: moreLinesText(lines.length - LINES_SHOWN) })
  }
  changes.push({ field: 'Balanced', before: null, after: balancedText(lines) })
  if (d.reason) changes.push({ field: 'Reason', before: null, after: d.reason })
  const total = new Decimal(d.total_debits).toFixed(2)
  return {
    entityId: d.entity_id,
    summary: {
      title: postJournalTitle(d.description),
      recordLabel: d.company_name,
      recordLink: `/finance/accounting/journals?entity=${d.entity_id}&journal=${d.id}`,
      amount: { value: total, currency: 'NGN' as const, ngnValue: total },
      changes,
      actionLabel: 'Approve journal',
    },
  }
}

/**
 * Whoever drafted the journal, whoever sent it, and anyone else who saved it on the way (decision
 * 0074, owner Q8: nobody approves a journal they wrote), each with their own reason.
 */
async function excludedFromPost(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: PostPayload,
): Promise<ApprovalExclusion[]> {
  const d = await draftForApproval(tx, ctx, p.draftId)
  if (!d) return []
  const out: ApprovalExclusion[] = [
    { userId: d.created_by_user_id, reason: JOURNAL_DRAFTER_EXCLUDED },
  ]
  if (d.sent_by_user_id && d.sent_by_user_id !== d.created_by_user_id) {
    out.push({ userId: d.sent_by_user_id, reason: JOURNAL_SENDER_EXCLUDED })
  }
  const named = new Set(out.map((e) => e.userId))
  for (const userId of d.editor_user_ids) {
    if (named.has(userId)) continue
    named.add(userId)
    out.push({ userId, reason: JOURNAL_EDITOR_EXCLUDED })
  }
  return out
}

export const journalPlugin: ApprovalPlugin<JournalPayload> = {
  key: JOURNAL_ACTION,
  ownStaleNote: true,
  permission: { module: 'accounting', action: 'create' },
  payload: journalPayload,
  subject(p) {
    switch (p.kind) {
      case 'post':
        return { type: DRAFT_TARGET, id: p.draftId }
      case 'reverse':
        return { type: ENTRY_TARGET, id: p.entryId }
    }
  },
  describe(tx, ctx, p) {
    switch (p.kind) {
      case 'post':
        return describePost(tx, ctx, p)
      case 'reverse':
        return describeReverse(tx, ctx, p)
    }
  },
  excluded(tx, ctx, p) {
    switch (p.kind) {
      case 'post':
        return excludedFromPost(tx, ctx, p)
      case 'reverse':
        return excludedFromReverse(tx, ctx, p)
    }
  },
  execute(tx, ctx, p, meta) {
    switch (p.kind) {
      case 'post':
        return executePost(tx, ctx, p, meta)
      case 'reverse':
        return executeReverse(tx, ctx, p, meta)
    }
  },
  async released(tx, organizationId, p, ended: Released) {
    switch (p.kind) {
      case 'post':
        return releaseDraft(tx, organizationId, p, ended)
      // A reversal holds nothing while it waits: the entry stays as it was.
      case 'reverse':
        return
    }
  },
  async appliesTo(tx, ctx, subject) {
    if (subject.type === ENTRY_TARGET) {
      const e = await entryForApproval(tx, ctx, subject.id)
      if (!e) throw notFound()
      return { applies: true, entityId: e.entity_id }
    }
    if (subject.type !== DRAFT_TARGET) return { applies: false, entityId: null }
    const d = await draftForApproval(tx, ctx, subject.id)
    if (!d) throw notFound()
    return { applies: true, entityId: d.entity_id }
  },
}
