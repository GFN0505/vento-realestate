import { randomUUID } from 'node:crypto'
import {
  type ManualLineInput,
  reverseEntryInput,
  saveDraftInput,
  sendDraftInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import type { DbOrTx } from '@/db/client'
import { ledgerAccounts } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { contextFor, createCustomRole, createMember } from '@/test/factories'
import { DAY, ledgerWorld } from '../ledger.test-world'
import { saveDraft } from './draft'
import { sendDraft } from './send'

// Manual journals' test world (Finance slice 5 plan §9): ledgerWorld (Victoria started on 30 Nov
// 2026 with Wema ··6789, Parkview not started) with the default rules, Aisha (Finance) who
// drafts, Musa (Finance) who sends or approves, Olumide the owner, and Bola, a custom role with
// Accounting view and create only (no approve: control accounts are hers to draft, not post).

export async function manualWorld(tx: DbOrTx) {
  const w = await ledgerWorld(tx)
  await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
  const aisha = await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
  const musa = await createMember(tx, w.org, { role: 'finance', name: 'Musa Danjuma' })
  const clerk = await createCustomRole(tx, w.org, {
    name: 'Accounts clerk',
    permissions: { accounting: ['view', 'create'] },
  })
  const bola = await createMember(tx, w.org, {
    role: 'viewer',
    roleId: clerk.id,
    name: 'Bola Ade',
  })
  const ctx = {
    aisha: await contextFor(tx, aisha.user, w.org),
    musa: await contextFor(tx, musa.user, w.org),
    owner: await contextFor(tx, w.org.owner, w.org),
    bola: await contextFor(tx, bola.user, w.org),
  }
  /** The bank's own ledger account (a child of 1110 for Wema ··6789). */
  const [wemaAccount] = await tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.organizationId, w.org.id),
        eq(ledgerAccounts.collectionAccountId, w.wema),
      ),
    )
  if (!wemaAccount) throw new Error('no Wema ledger account')
  const prepaid = await w.accountId('1240')
  return { ...w, aisha, musa, bola, ctx, prepaid, wemaAccount: wemaAccount.id }
}
export type ManualWorld = Awaited<ReturnType<typeof manualWorld>>

/** Dr prepayments, Cr Wema: the seed's journal. */
export const prepaidLines = (w: ManualWorld, amount = '1250000.00'): ManualLineInput[] => [
  { accountId: w.prepaid, side: 'debit', amount, memo: 'Site insurance' },
  { accountId: w.wemaAccount, side: 'credit', amount },
]

export function draftInput(w: ManualWorld, more: Record<string, unknown> = {}) {
  return saveDraftInput.parse({
    clientKey: randomUUID(),
    entityId: w.victoria.id,
    entryOn: DAY,
    description: 'Prepaid site insurance',
    lines: prepaidLines(w),
    ...more,
  })
}

export function sendInput(w: ManualWorld, more: Record<string, unknown> = {}) {
  return sendDraftInput.parse({ ...draftInput(w), note: 'Six months paid in advance', ...more })
}

/** Aisha sends the prepaid journal; returns the draft and its request. */
export async function sentJournal(w: ManualWorld, more: Record<string, unknown> = {}) {
  const sent = await sendDraft(w.ctx.aisha, sendInput(w, more))
  const requestId = sent.draft.waiting?.requestId
  if (!requestId) throw new Error('journal not waiting')
  return { draft: sent.draft, requestId, notice: sent.notice }
}

export const approve = (ctx: Parameters<typeof decide>[0], requestId: string) =>
  decide(ctx, { requestId, decision: 'approve' }, approvalPlugins())

export const reject = (ctx: Parameters<typeof decide>[0], requestId: string, comment: string) =>
  decide(ctx, { requestId, decision: 'reject', comment }, approvalPlugins())

export { saveDraft }

/** The posted entry for a draft, with its lines' sums. */
export async function postedEntry(tx: DbOrTx, orgId: string, draftId: string) {
  const result = await tx.execute<{
    id: string
    number: number
    entity_id: string
    entry_date: string
    approval_request_id: string | null
    debits: string
    credits: string
    lines: number
  }>(sql`
    select e.id, e.number, e.entity_id, e.entry_date::text, e.approval_request_id,
      sum(l.debit)::text as debits, sum(l.credit)::text as credits, count(l.id)::int as lines
    from journal_entries e join journal_lines l
      on l.organization_id = e.organization_id and l.entry_id = e.id
    where e.organization_id = ${orgId} and e.source_type = 'manual_journal'
      and e.source_id = ${draftId}
    group by e.id
  `)
  return result.rows
}

/** Aisha's prepaid journal, sent and approved by Musa: the posted entry's id and JE number. */
export async function postedJournal(w: ManualWorld, more: Record<string, unknown> = {}) {
  const { draft, requestId } = await sentJournal(w, more)
  await approve(w.ctx.musa, requestId)
  const [entry] = await postedEntry(w.ctx.aisha.db, w.org.id, draft.id)
  if (!entry) throw new Error('journal not posted')
  return { draftId: draft.id, entryId: entry.id, number: entry.number, requestId }
}

/** Reverse journal's input: dated the journal's own day by default. */
export function reverseInput(entryId: string, more: Record<string, unknown> = {}) {
  return reverseEntryInput.parse({ entryId, on: DAY, reason: 'Posted twice', ...more })
}
