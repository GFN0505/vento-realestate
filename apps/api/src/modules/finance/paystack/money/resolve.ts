import {
  allocate,
  allocationDigest,
  maskEmail,
  moneyText,
  receiptRef,
  type resolveUnmatchedInput,
  subscriptionRef,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts, receipts } from '@/db/schema'
import { conflict, isGuardViolation } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { holdBooks, readBooks } from '@/modules/ledger/seam'
import { closedOr } from '@/modules/payments/ledger-seam'
import { scheduleOf } from '@/modules/payments/money-read'
import { subscriptionNow } from '@/modules/payments/receipt-access'
import { allocatable, lockBuyerKey } from '@/modules/payments/receipt-parts'
import { lockForMoney, onMoneyChanged } from '@/modules/sales/seam'
import { assertSaleTakes, matchDayFor, saleForRow } from './match-preview'
import { writePaystackReceipt } from './paystack-receipt'
import { UNMATCHED_TARGET } from './unmatched'
import {
  assertQueueNaira,
  assertQueueOpen,
  lockQueueRow,
  type QueueRow,
  queueRowInScope,
} from './unmatched-row'

// **Match and issue receipt** (Finance slice 13 plan §2 rule 6, decision 0093): Finance create, no
// approval (owner, spec): Paystack already confirmed the money, the receipt only places it, and a
// wrong match is undone by the approved *Reverse receipt*, which reopens the row. One transaction,
// in the lock order company posting lock (shared) → project → buyer (KEY SHARE) → sale (FOR
// UPDATE) → the row (FOR UPDATE) → books settings → chart (the posting), with no network call. The
// receipt is a normal receipt on the sale (allocation, statements, refunds and reversal all apply)
// into the row's gateway, naming the row's Paystack transaction and the row, recorded by the
// person who matched it; the receipt source debits suspense or opening balance equity
// (receipt-debit.ts). The row is idempotent on its own: the same submit again (the person who
// matched it, the same sale, the same allocation digest, the receipt not reversed) answers the
// receipt it made, and any other finds it resolved and is refused with who matched it, so a retry
// never makes a second receipt (0131 backs it up). The PDF and email go after commit (the
// router), not again for a replay: the delivery sweep catches a first one that failed.

export type Resolved = {
  receiptId: string
  number: string
  emailTo: string | null
  /** The same submit again: the receipt it made before, nothing written, nothing sent. */
  replayed: boolean
}

const ALLOCATION_CHANGED = (sale: string) =>
  `${sale} changed since you looked. Check the allocation again.`

async function buyerEmail(tx: DbOrTx, organizationId: string, contactId: string) {
  const [c] = await tx
    .select({ email: contacts.email })
    .from(contacts)
    .where(and(eq(contacts.organizationId, organizationId), eq(contacts.id, contactId)))
  return c?.email ? maskEmail(c.email.toLowerCase()) : null
}

async function markResolved(
  tx: DbOrTx,
  ctx: ServiceContext,
  row: QueueRow,
  receiptId: string,
  digest: string,
) {
  await tx.execute(sql`update unmatched_money set status = 'resolved',
      resolved_receipt_id = ${receiptId}, resolved_by_user_id = ${ctx.user.id},
      resolved_at = now(), resolved_digest = ${digest}, updated_at = now()
    where organization_id = ${ctx.organizationId} and id = ${row.id} and status = 'open'`)
}

const numberOf = async (tx: DbOrTx, organizationId: string, receiptId: string) => {
  const [made] = await tx
    .select({ number: receipts.number })
    .from(receipts)
    .where(and(eq(receipts.organizationId, organizationId), eq(receipts.id, receiptId)))
  return receiptRef(made?.number ?? 0)
}

/** The same submit again, from the person who matched it: the receipt it made, else null. */
function replayOf(
  row: QueueRow,
  ctx: ServiceContext,
  input: z.output<typeof resolveUnmatchedInput>,
): string | null {
  const same =
    row.status === 'resolved' &&
    row.resolvedByUserId === ctx.user.id &&
    row.resolvedSaleId === input.subscriptionId &&
    row.resolvedDigest === input.expectedAllocation &&
    row.resolvedReceiptStatus !== null &&
    row.resolvedReceiptStatus !== 'reversed'
  return same ? row.resolvedReceiptId : null
}

async function write(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: z.output<typeof resolveUnmatchedInput>,
  today: string,
): Promise<Resolved> {
  // Scope first (NOT_FOUND outside it), unlocked; then the locks in order.
  const seen = await queueRowInScope(tx, ctx, input.id)
  const before = await saleForRow(tx, ctx, seen, input.subscriptionId)
  await holdBooks(tx, ctx.organizationId, seen.entityId, before.projectId)
  await lockBuyerKey(tx, ctx.organizationId, before.contactId)
  const seam = { organizationId: ctx.organizationId, actor: actorOf(ctx) }
  await lockForMoney(tx, seam, [before.id])
  const row = await lockQueueRow(tx, ctx, input.id)
  const replayed = replayOf(row, ctx, input)
  if (replayed) {
    return {
      receiptId: replayed,
      number: await numberOf(tx, ctx.organizationId, replayed),
      emailTo: await buyerEmail(tx, ctx.organizationId, before.contactId),
      replayed: true,
    }
  }
  assertQueueOpen(row)
  assertQueueNaira(row)
  const s = await subscriptionNow(tx, ctx.organizationId, before.id)
  assertSaleTakes(s)
  const books = await readBooks(tx, ctx.organizationId, row.entityId)
  const receivedOn = await matchDayFor(tx, ctx.organizationId, row, books, s.subscribedOn)
  const rows = await scheduleOf(tx, ctx.organizationId, s.id, today)
  const allocation = allocate(allocatable(rows), row.amount)
  if (allocationDigest(allocation) !== input.expectedAllocation) {
    throw conflict('allocation_changed', ALLOCATION_CHANGED(subscriptionRef(s.number)))
  }
  const receiptId = await writePaystackReceipt(
    tx,
    {
      organizationId: ctx.organizationId,
      organizationName: ctx.organizationName,
      transactionId: row.paystackTransactionId,
      gatewayAccountId: row.gatewayAccountId,
      today,
      matched: { userId: ctx.user.id, name: ctx.user.name, unmatchedMoneyId: row.id },
    },
    s,
    rows,
    {
      subscriptionId: s.id,
      amount: row.amount,
      lines: allocation.lines,
      credit: allocation.credit,
    },
    { channel: row.channel, reference: row.reference, receivedOn, paidOn: row.receivedOn },
  )
  await markResolved(tx, ctx, row, receiptId, input.expectedAllocation)
  const number = await numberOf(tx, ctx.organizationId, receiptId)
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.unmatched.resolved',
    actor: actorOf(ctx),
    target: { type: UNMATCHED_TARGET, id: row.id, label: moneyText(row.amount, 'NGN') },
    before: { status: 'open' },
    after: { status: 'resolved', receipt: number, sale: subscriptionRef(s.number) },
    // Ids and amounts only: never the payer, the narration or an account number.
    metadata: {
      entityId: row.entityId,
      projectId: s.projectId,
      subscriptionId: s.id,
      receiptId,
      paystackTransactionId: row.paystackTransactionId,
      amount: row.amount,
      currency: 'NGN',
      receivedOn,
      paidOn: row.receivedOn,
      rows: allocation.lines.length,
      credit: allocation.credit,
    },
  })
  await onMoneyChanged(tx, seam, [s.id], today)
  return {
    receiptId,
    number,
    emailTo: await buyerEmail(tx, ctx.organizationId, s.contactId),
    replayed: false,
  }
}

export async function resolveUnmatched(
  ctx: ServiceContext,
  input: z.output<typeof resolveUnmatchedInput>,
  today: string,
): Promise<Resolved> {
  try {
    return await ctx.db.transaction((tx) => write(tx, ctx, input, today))
  } catch (error) {
    // The row lock decides first; the trigger only stops a path that skipped it.
    if (isGuardViolation(error, 'receipts_one_match')) {
      throw conflict('unmatched_not_open', 'This money was matched meanwhile. Open it again.')
    }
    throw closedOr(error)
  }
}
