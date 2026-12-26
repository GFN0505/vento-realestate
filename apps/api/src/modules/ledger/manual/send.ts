import {
  controlReasonNeededMessage,
  type JournalDraft,
  MIN_JOURNAL_LINES,
  moneyText,
  notBalancedMessage,
  type sendDraftInput,
  TOO_FEW_LINES_MESSAGE,
  toMoneyString,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { requestOrRun, waitingNotice } from '@/approvals/engine'
import type { AfterCommit } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { journalDrafts } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { badRequest, conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { journalPlugin } from './approvals'
import { type DraftRecord, draftStale, ledgerReady, notADraft, saveInTx, totalsOf } from './draft'
import { readDraft, storedLines } from './read'

// Send for approval (Finance slice 5 plan §5 "Send", decision 0074), in one transaction:
//   1. Save, as save does (the same checks, the same locks).
//   2. Refuse fewer than two lines, debits and credits that differ by any amount in naira (no
//      automatic rounding line, owner Q7), and a control line without a reason.
//   3. The draft sent: who and when, its total frozen (0100's guard), the version bumped.
//   4. requestOrRun. With no rule, or nobody else to approve, the engine refuses before anything
//      is saved and the whole transaction rolls back: the draft stays as it was, and the sheet
//      still holds what was typed.

type Input = z.output<typeof sendDraftInput>

export type Sent = {
  draft: JournalDraft
  notice: string
  emails: EmailMessage[]
  afterCommit: AfterCommit | null
}

/**
 * A send whose client key already has a draft and no `id` (its first answer was lost). Already
 * sent: the same answer again, nothing saved or emailed. Still a draft: CONFLICT `stale`, since
 * its stored lines may not be the ones in this call and only those may be sent. Posted or
 * discarded: those refusals.
 */
async function replayed(tx: DbOrTx, ctx: ServiceContext, draft: DraftRecord): Promise<Sent> {
  if (draft.status === 'sent' && draft.approvalRequestId) {
    return {
      draft: await readDraft(tx, ctx, draft.id),
      notice: await waitingNotice(tx, ctx.organizationId, draft.approvalRequestId),
      emails: [],
      afterCommit: null,
    }
  }
  if (draft.status === 'draft') throw draftStale()
  throw notADraft(draft.status)
}

/** The draft's refusals at send, from its lines as stored. */
async function assertSendable(tx: DbOrTx, organizationId: string, draft: DraftRecord) {
  const rows = await storedLines(tx, organizationId, draft.id)
  if (rows.length < MIN_JOURNAL_LINES) {
    throw conflict('too_few_lines', TOO_FEW_LINES_MESSAGE, { field: 'account' })
  }
  const totals = totalsOf(rows)
  if (!totals.net.isZero()) {
    const words = notBalancedMessage(moneyText(totals.net.abs(), 'NGN'))
    throw conflict('not_balanced', words, { field: 'amount' })
  }
  const control = rows.find((r) => r.control)
  if (control && !draft.reason) {
    const words = controlReasonNeededMessage(control.account_name)
    throw badRequest('reason_required', words, { field: 'reason' })
  }
  return { lines: rows.length, totalDebits: toMoneyString(totals.debits) }
}

/**
 * Saves and sends the draft for approval. As save, plus CONFLICT `too_few_lines`,
 * `not_balanced`, and the engine's `no_rule` / `no_approver`; BAD_REQUEST `reason_required`
 * (the control reason, `field: 'reason'`, or the engine's note).
 */
export async function sendDraft(ctx: ServiceContext, input: Input): Promise<Sent> {
  await ledgerReady(ctx)
  return ctx.db.transaction(async (tx) => {
    const org = ctx.organizationId
    const { note, ...draftInput } = input
    const saved = await saveInTx(tx, ctx, draftInput)
    if (saved.lines === null) return replayed(tx, ctx, saved.draft)
    if (saved.draft.status !== 'draft') throw notADraft(saved.draft.status)
    const { lines, totalDebits } = await assertSendable(tx, org, saved.draft)
    const [sent] = await tx
      .update(journalDrafts)
      .set({
        status: 'sent',
        sentAt: sql`now()`,
        sentByUserId: ctx.user.id,
        totalDebits,
        lineCount: lines,
        version: sql`${journalDrafts.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(journalDrafts.organizationId, org), eq(journalDrafts.id, saved.draft.id)))
      .returning()
    if (!sent) throw new Error('journal draft vanished under its lock')
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.journal.requested',
      actor: actorOf(ctx),
      target: { type: 'journal_draft', id: sent.id, label: sent.description },
      metadata: { entityId: sent.entityId, entryOn: sent.entryOn, lines, totalDebits },
    })
    const outcome = await requestOrRun(tx, ctx, journalPlugin, {
      payload: { kind: 'post', draftId: sent.id, version: sent.version },
      reason: note ?? null,
    })
    if (!outcome.ran) {
      await tx
        .update(journalDrafts)
        .set({ approvalRequestId: outcome.requestId })
        .where(and(eq(journalDrafts.organizationId, org), eq(journalDrafts.id, sent.id)))
    }
    return {
      draft: await readDraft(tx, ctx, sent.id),
      notice: outcome.ran ? outcome.result.notice : outcome.notice,
      emails: outcome.ran ? outcome.result.emails : outcome.emails,
      afterCommit: outcome.ran ? outcome.result.afterCommit : null,
    }
  })
}
