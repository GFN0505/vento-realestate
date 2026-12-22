import { dueDateText, type reverseReceiptInput } from '@vento/shared'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { pendingRequestId, requestOrRun } from '@/approvals/engine'
import type { EmailMessage } from '@/email/mailer'
import { conflict } from '@/lib/errors'
import { endingOf } from '@/modules/sales/seam'
import { receiptReversePlugin } from './receipt-reverse.approvals'
import { scopedReceipt } from './receipts-read'

/**
 * Sales slice 7 (question 3): an ended sale's refund was worked out from its receipts and frozen,
 * so none of them can be reversed afterwards (0085 refuses it too).
 */
export function saleEndedRefusal(
  subscriptionNumber: string,
  ending: { kind: 'cancelled' | 'defaulted'; endedOn: string },
) {
  return conflict(
    'sale_ended',
    `${subscriptionNumber} was ${ending.kind} on ${dueDateText(ending.endedOn)}, and its refund was worked out with this receipt, so it can't be reversed.`,
  )
}

// Asking for a reversal (finance.edit, payments plan §6): always through the approvals engine.
// Nothing changes until the last approval; with no rule for the company, or nobody else to
// approve, it's refused before anything is saved. Emails to approvers go after commit (router).

export type ReverseOutcome =
  | { status: 'pending'; requestId: string; waitingOn: string; emails: EmailMessage[] }
  | { status: 'done'; receiptId: string; emails: EmailMessage[] }

export async function requestReversal(
  ctx: ServiceContext,
  input: z.output<typeof reverseReceiptInput>,
): Promise<ReverseOutcome> {
  return ctx.db.transaction(async (tx) => {
    const row = await scopedReceipt(tx, ctx, input.id)
    if (row.status === 'reversed') {
      throw conflict('already_reversed', `${row.number} is already reversed.`)
    }
    const ending = await endingOf(tx, ctx, row.subscriptionId)
    if (ending) throw saleEndedRefusal(row.subscriptionNumber, ending)
    // Unlocked on purpose: if the two requests still cross, whichever is approved second expires
    // (the ending re-checks for a waiting reversal, and a reversal re-checks for an ending).
    const endRequest = await pendingRequestId(tx, ctx.organizationId, 'sales.subscription.end', {
      type: 'subscription',
      id: row.subscriptionId,
    })
    if (endRequest) {
      throw conflict(
        'end_waiting',
        `Ending ${row.subscriptionNumber} is waiting for approval. Decide it before reversing ${row.number}.`,
        { requestId: endRequest },
      )
    }
    const out = await requestOrRun(tx, ctx, receiptReversePlugin, {
      payload: { receiptId: input.id, reason: input.reason, note: input.note },
      reason: input.note,
    })
    if (out.ran) return { status: 'done', receiptId: input.id, emails: out.result.emails }
    return {
      status: 'pending',
      requestId: out.requestId,
      waitingOn: out.waitingOn,
      emails: out.emails,
    }
  })
}
