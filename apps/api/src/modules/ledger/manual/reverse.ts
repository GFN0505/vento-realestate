import { ORPCError } from '@orpc/server'
import {
  hasPermission,
  journalRef,
  REVERSAL_WAITING_MESSAGE,
  type reverseEntryInput,
} from '@vento/shared'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { requestOrRun } from '@/approvals/engine'
import type { AfterCommit } from '@/approvals/plugin'
import type { EmailMessage } from '@/email/mailer'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { holdBooks } from '../books'
import { companyInScope } from '../openings/round'
import { journalPlugin } from './approvals'
import { entryForApproval, reversalRefusal } from './reverse-checks'

// Reverse journal (Finance slice 5 plan §5 "Reverse", owner Q3; decision 0074), in one
// transaction: the entry read in the maker's companies (a manual journal's posting, else
// NOT_FOUND), its company live and the maker not limited to projects; the company's posting lock
// (shared), so a lock or a posting in flight is waited for; the checks in reverse-checks.ts;
// audited; then requestOrRun with the `reverse` payload. The engine excludes the maker, and the
// plug-in the journal's drafter, so a reversal always waits for someone else. Nothing is stored
// on the entry while it waits: the pending request (subject: the entry) is the waiting state.

type Input = z.output<typeof reverseEntryInput>

export type ReversalAsked = {
  notice: string
  emails: EmailMessage[]
  afterCommit: AfterCommit | null
}

/** The engine's "already waiting" (two makers racing past the check) in this action's words. */
function asWaiting(error: unknown): unknown {
  const reason = error instanceof ORPCError ? (error.data as { reason?: string })?.reason : null
  return reason === 'approval_pending'
    ? conflict('reversal_waiting', REVERSAL_WAITING_MESSAGE)
    : error
}

/**
 * Asks for the entry's reversal. NOT_FOUND: not a manual journal, another organization's, or a
 * company outside the maker's scope (or archived). CONFLICT `is_reversal`, `already_reversed`,
 * `reversal_waiting`, `books_locked` / `books_before_start`, `account_off`, `account_dimension`,
 * and the engine's `no_rule` / `no_approver`. BAD_REQUEST `date_in_future`, `before_original`.
 */
export async function reverseEntry(ctx: ServiceContext, input: Input): Promise<ReversalAsked> {
  return ctx.db.transaction(async (tx) => {
    const org = ctx.organizationId
    const e = await entryForApproval(tx, ctx, input.entryId)
    if (!e) throw notFound()
    await companyInScope(tx, ctx, e.entity_id)
    await holdBooks(tx, org, e.entity_id)
    const refusal = await reversalRefusal(tx, org, e, input.on, {
      waiting: true,
      canApprove: hasPermission(ctx.member.permissions, 'accounting', 'approve'),
    })
    if (refusal) throw refusal
    const number = journalRef(e.number)
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.journal.reversal_requested',
      actor: actorOf(ctx),
      target: { type: 'journal_entry', id: e.id, label: `${number} · ${e.description}` },
      metadata: {
        entityId: e.entity_id,
        draftId: e.source_id,
        number,
        on: input.on,
        reason: input.reason,
      },
    })
    const outcome = await requestOrRun(tx, ctx, journalPlugin, {
      payload: { kind: 'reverse', entryId: e.id, on: input.on, reason: input.reason },
      // Approvers read why: the maker's note, else the reversal's own reason.
      reason: input.note ?? input.reason,
    }).catch((error: unknown) => {
      throw asWaiting(error)
    })
    if (outcome.ran) {
      const { notice, emails, afterCommit } = outcome.result
      return { notice, emails, afterCommit }
    }
    return { notice: outcome.notice, emails: outcome.emails, afterCommit: null }
  })
}
