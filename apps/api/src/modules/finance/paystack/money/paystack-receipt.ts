import type { ScheduleLine } from '@vento/shared'
import {
  type Allocation,
  moneyText,
  RECORDED_BY_PAYSTACK,
  type ReceiptMethod,
  receiptRef,
  type SaleReceipt,
} from '@vento/shared'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { receiptAllocations, receipts } from '@/db/schema'
import { nextNumber } from '@/lib/counters'
import { recordAudit } from '@/modules/audit/audit.service'
import { post } from '@/modules/ledger/seam'
import { subscriptionMoney } from '@/modules/payments/money-read'
import { raisePaidTwice } from '@/modules/payments/paid-twice/raise'
import { type MoneySubscription, RECEIPT_TARGET } from '@/modules/payments/receipt-access'
import { factsOf, moneyAfter, snapshotOf } from '@/modules/payments/receipt-parts'
import type { Facts } from './classify'

// One Paystack receipt (Finance slice 12 plan §2 rule 8, decision 0089), inside settle.ts's
// transaction after every lock is held: a number from the shared receipt counter, the snapshot
// ("Recorded by Paystack", into the company's gateway, the reference), its allocation lines, the
// audit by System, and the posting through the existing receipt source (Dr the gateway's 1180
// child / Cr 2200 and 2210 by the split). Never held: it isn't cash, and no person decided it.
// The PDF and email go after commit (deliverReceipt), and the sweep catches a crash in between.
// Finance slice 13 (decision 0093): the same writer issues a receipt matched from Unmatched money
// in, with the person who matched it as recorder and actor and the row it came from; the receipt
// source then debits suspense (or opening balance equity) instead of the gateway.

/** Bank references are at most 80 characters on a receipt; the transaction keeps the whole. */
const REFERENCE_MAX = 80

export type PaystackReceiptCtx = {
  organizationId: string
  organizationName: string
  transactionId: string
  gatewayAccountId: string
  today: string
  /** Matched from the queue by a person (slice 13); absent for Paystack's own receipts. */
  matched?: { userId: string; name: string; unmatchedMoneyId: string }
}

/** What the receipt takes from the payment: its channel, reference and the day it's dated. */
/**
 * The payment as the receipt prints it. `paidOn` is the Lagos day Paystack was paid, when the
 * receipt is dated another day (matched later); the receipt's own day otherwise.
 */
export type ReceiptPayment = Pick<Facts, 'channel' | 'reference' | 'receivedOn'> & {
  paidOn?: string
}

/** `card` when Paystack says card; every other channel (transfer, bank, USSD) is a transfer. */
export const methodOf = (channel: string): ReceiptMethod =>
  channel === 'card' ? 'card' : 'bank_transfer'

export async function writePaystackReceipt(
  tx: DbOrTx,
  ctx: PaystackReceiptCtx,
  s: MoneySubscription,
  rows: readonly ScheduleLine[],
  part: SaleReceipt,
  t: ReceiptPayment,
): Promise<string> {
  const actor = ctx.matched ? { userId: ctx.matched.userId, name: ctx.matched.name } : SYSTEM_ACTOR
  const allocation: Allocation = { lines: part.lines, credit: part.credit }
  const facts = await factsOf(tx, ctx.organizationId, s)
  const money = (await subscriptionMoney(tx, ctx.organizationId, [s], ctx.today)).get(s.id)
  if (!money) throw new Error('paystack receipt: the sale has no money')
  const number = await nextNumber(tx, ctx.organizationId, 'receipt')
  const method = methodOf(t.channel)
  const bankReference = t.reference.length <= REFERENCE_MAX ? t.reference : null
  const drawn = await snapshotOf(
    tx,
    { id: ctx.organizationId, name: ctx.organizationName },
    s,
    facts,
    {
      number,
      receivedOn: t.receivedOn,
      amount: part.amount,
      currency: 'NGN',
      amountNgn: part.amount,
      fx: null,
      method,
      bankReference,
      recordedByName: ctx.matched?.name ?? RECORDED_BY_PAYSTACK,
      account: { bankName: 'Paystack', accountNumber: null },
      allocation,
      after: moneyAfter(money, rows, allocation, part.amount, ctx.today),
      today: ctx.today,
    },
  )
  const snapshot = { ...drawn, paidThroughPaystackOn: t.paidOn ?? t.receivedOn }
  const [made] = await tx
    .insert(receipts)
    .values({
      organizationId: ctx.organizationId,
      entityId: s.entityId,
      subscriptionId: s.id,
      contactId: s.contactId,
      kind: 'receipt',
      number,
      receivedOn: t.receivedOn,
      amount: part.amount,
      currency: 'NGN',
      amountNgn: part.amount,
      method,
      collectionAccountId: ctx.gatewayAccountId,
      bankReference,
      status: 'recorded',
      recordedByUserId: ctx.matched?.userId ?? null,
      paystackTransactionId: ctx.transactionId,
      unmatchedMoneyId: ctx.matched?.unmatchedMoneyId ?? null,
      snapshot,
    })
    .returning({ id: receipts.id })
  if (!made) throw new Error('paystack receipt insert returned nothing')
  if (part.lines.length) {
    await tx.insert(receiptAllocations).values(
      part.lines.map((l) => ({
        organizationId: ctx.organizationId,
        receiptId: made.id,
        subscriptionId: s.id,
        scheduleRowId: l.scheduleRowId,
        amount: l.amount,
        currency: 'NGN',
      })),
    )
  }
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.receipt.recorded',
    actor,
    target: { type: RECEIPT_TARGET, id: made.id, label: receiptRef(number) },
    after: {
      amount: moneyText(part.amount, 'NGN'),
      receivedOn: t.receivedOn,
      method,
      account: 'Paystack',
    },
    metadata: {
      subscriptionId: s.id,
      entityId: s.entityId,
      projectId: s.projectId,
      amount: part.amount,
      currency: 'NGN',
      amountNgn: part.amount,
      rows: part.lines.length,
      credit: part.credit,
      paystackTransactionId: ctx.transactionId,
      reference: t.reference,
      channel: t.channel,
      unmatchedMoneyId: ctx.matched?.unmatchedMoneyId ?? null,
    },
  })
  await post(
    tx,
    { organizationId: ctx.organizationId, ...actor },
    {
      source: 'receipt',
      id: made.id,
      event: 'recorded',
    },
  )
  // Three ways to get paid B3b: the same amount already in by bank transfer, or a buyer's waiting
  // "I've sent it" for it, is a Paid twice? (both kept; this one is credit on the sale).
  await raisePaidTwice(tx, { organizationId: ctx.organizationId, receiptId: made.id, actor })
  return made.id
}
