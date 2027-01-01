import { ORPCError } from '@orpc/server'
import { type ConfirmLinesOutput, type confirmLinesInput, STATEMENT_MESSAGES } from '@vento/shared'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { logger } from '@/lib/logger'
import { lineDigest, lineInScope } from './line'
import { linkLineIn } from './link'
import { lineReceiptError } from './match'
import { type LineReceipt, writeLineReceipt } from './record'

// **Confirm all exact matches** (Finance slice 14 plan §2 rule 6): up to 25 lines a call, each in
// its own transaction, so one line refused never undoes the others and no transaction holds 25
// sales. Each line's proposal is read again under its lock and must be the one the page read (its
// digest); a line that changed is skipped with "Changed since you looked; check it again".
// `already_recorded` and `settlement` link, `exact` records a receipt. Only naira lines: a
// foreign line always needs its rate confirmed one by one. The router delivers the receipts.

export type Confirmed = ConfirmLinesOutput & { receipts: LineReceipt[] }

const CONFIRMABLE = new Set(['already_recorded', 'settlement', 'exact'])

function wordsOf(error: unknown): string {
  if (error instanceof ORPCError && error.code !== 'INTERNAL_SERVER_ERROR') return error.message
  logger.error('Statement line confirm failed', {
    name: error instanceof Error ? error.name : 'unknown',
  })
  return "This line couldn't be confirmed. Try it on its own."
}

async function confirmOne(
  ctx: ServiceContext,
  lineId: string,
  digest: string,
  today: string,
): Promise<{ match: ConfirmLinesOutput['done'][number]['match']; receipt: LineReceipt | null }> {
  const line = await lineInScope(ctx.db, ctx, lineId)
  // A line this person already confirmed (a retried batch) answers as done.
  if (line.match !== null && line.matchedByUserId === ctx.user.id && lineDigest(line) === digest) {
    return { match: line.match, receipt: null }
  }
  if (!CONFIRMABLE.has(line.proposal) || line.currency !== 'NGN' || lineDigest(line) !== digest) {
    throw new ORPCError('CONFLICT', { message: STATEMENT_MESSAGES.changed })
  }
  if (line.proposal === 'exact') {
    if (!line.proposedSubscriptionId) throw new Error('an exact line names its sale')
    const receipt = await ctx.db
      .transaction((tx) =>
        writeLineReceipt(
          tx,
          ctx,
          {
            lineId,
            subscriptionId: line.proposedSubscriptionId as string,
            fx: null,
            confirmed: { exact: { digest } },
          },
          today,
        ),
      )
      .catch((error: unknown) => {
        throw lineReceiptError(error)
      })
    return { match: 'receipt_recorded', receipt }
  }
  const target =
    line.proposal === 'already_recorded' && line.proposedReceiptId
      ? { receiptId: line.proposedReceiptId }
      : line.proposedSettlementId
        ? { settlementId: line.proposedSettlementId }
        : null
  if (!target) throw new Error('a proposal names its target')
  const done = await ctx.db
    .transaction((tx) => linkLineIn(tx, ctx, lineId, target, digest))
    .catch((error: unknown) => {
      throw lineReceiptError(error)
    })
  return { match: done.match, receipt: null }
}

export async function confirmLines(
  ctx: ServiceContext,
  input: z.output<typeof confirmLinesInput>,
  today: string,
): Promise<Confirmed> {
  const out: Confirmed = { done: [], skipped: [], receipts: [] }
  // One at a time, in the order sent: the lines of one sale never race each other.
  for (const lineId of input.lineIds) {
    const digest = input.expected[lineId]
    if (!digest) {
      out.skipped.push({ lineId, words: STATEMENT_MESSAGES.changed })
      continue
    }
    try {
      const r = await confirmOne(ctx, lineId, digest, today)
      out.done.push({
        lineId,
        match: r.match,
        receipt: r.receipt ? { id: r.receipt.receiptId, number: r.receipt.number } : null,
      })
      if (r.receipt && !r.receipt.replayed) out.receipts.push(r.receipt)
    } catch (error) {
      // NOT_FOUND (another organization's id, or outside scope) says nothing more than skipped.
      out.skipped.push({ lineId, words: wordsOf(error) })
    }
  }
  return out
}
