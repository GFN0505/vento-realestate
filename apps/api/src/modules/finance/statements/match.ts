import {
  allocationDigest,
  type LineMatchPreview,
  type lineMatchPreviewInput,
  type MatchLineOutput,
  type matchLineInput,
} from '@vento/shared'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { readBooks } from '@/modules/ledger/seam'
import { closedOr } from '@/modules/payments/ledger-seam'
import { accountInScope } from './access'
import { assertLineOpen, assertReceiptable, lineInScope } from './line'
import { linkTaken } from './link'
import {
  assertSaleFits,
  type LineReceipt,
  lineReceiptPlan,
  methodOf,
  saleForLine,
  writeLineReceipt,
} from './record'

// **Find buyer** → **Match and issue receipt** on a statement line (Finance slice 14 plan §2
// rules 7–8): Finance create, no approval (as slice 13's match: the bank already holds the money,
// the receipt only places it, and a wrong match is undone by the approved Reverse receipt, which
// reopens the line). The preview is read without a lock; its digest comes back on submit.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

export async function previewLineMatch(
  ctx: Ctx,
  input: z.output<typeof lineMatchPreviewInput>,
  today: string,
): Promise<LineMatchPreview> {
  const db = ctx.db
  const line = await lineInScope(db, ctx, input.lineId)
  const account = await accountInScope(db, ctx, line.collectionAccountId)
  const sale = await saleForLine(db, ctx, line, input.subscriptionId)
  assertLineOpen(line)
  assertReceiptable(line)
  assertSaleFits(line, sale)
  const books = await readBooks(db, ctx.organizationId, line.entityId, { lock: false })
  const plan = await lineReceiptPlan(
    db,
    ctx.organizationId,
    line,
    sale,
    books,
    account.label,
    today,
  )
  return {
    receivedOn: plan.receivedOn,
    paidOn: line.lineOn,
    lines: plan.allocation.lines.map((l) => ({
      scheduleRowId: l.scheduleRowId,
      label: l.label,
      dueOn: l.dueOn,
      amount: l.amount,
      leftAfter: l.leftAfter,
    })),
    credit: plan.allocation.credit,
    method: methodOf(line),
    movedWords: plan.movedWords,
    digest: allocationDigest(plan.allocation),
  }
}

/** Errors a line's receipt maps the way Record receipt's do. */
export function lineReceiptError(error: unknown): unknown {
  return closedOr(linkTaken(error))
}

export async function matchLine(
  ctx: ServiceContext,
  input: z.output<typeof matchLineInput>,
  today: string,
): Promise<LineReceipt> {
  try {
    return await ctx.db.transaction((tx) =>
      writeLineReceipt(
        tx,
        ctx,
        {
          lineId: input.lineId,
          subscriptionId: input.subscriptionId,
          fx: input.fx ?? null,
          confirmed: { allocation: input.expectedAllocation },
          emailReceipt: input.emailReceipt,
        },
        today,
      ),
    )
  } catch (error) {
    throw lineReceiptError(error)
  }
}

export const matchOutput = (r: LineReceipt): MatchLineOutput => ({
  receipt: { id: r.receiptId, number: r.number },
  emailTo: r.emailTo,
  held: r.held,
})
