import type { reverseReceiptInput } from '@vento/shared'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { requestOrRun } from '@/approvals/engine'
import type { EmailMessage } from '@/email/mailer'
import { conflict } from '@/lib/errors'
import { receiptReversePlugin } from './receipt-reverse.approvals'
import { scopedReceipt } from './receipts-read'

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
