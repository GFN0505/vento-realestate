import {
  accountTail,
  addDays,
  allocate,
  allocationDigest,
  auditDateText,
  DUPLICATE_WINDOW_DAYS,
  lagosTodayIso,
  moneyText,
  type RecordReceiptParsed,
  receiptRef,
  referenceKey,
  subscriptionRef,
} from '@vento/shared'
import { and, eq, gte, lte, ne, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts, entities, receiptAllocations, receipts } from '@/db/schema'
import { bankNumber } from '@/lib/collection-accounts'
import { nextNumber } from '@/lib/counters'
import { badRequest, conflict, isUniqueViolation, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { assertOpen, holdBooks } from '@/modules/ledger/seam'
import { fxTolerancePercent, lockForMoney, onMoneyChanged } from '@/modules/sales/seam'
import { cashHold, ngnOrRefuse, type PayerKind } from './aml-cash'
import { closedOr, ledgerPost } from './ledger-seam'
import { scheduleOf, subscriptionMoney } from './money-read'
import { raisePaidTwice } from './paid-twice/raise'
import {
  type MoneySubscription,
  RECEIPT_TARGET,
  subscriptionInScope,
  subscriptionNow,
} from './receipt-access'
import {
  allocatable,
  assertTakesMoney,
  factsOf,
  lockBuyerKey,
  moneyAfter,
  snapshotOf,
} from './receipt-parts'
import { cbnComparison } from './receipt-rate'
import { keyReused, repeatOf } from './receipt-repeat'
import type { SeamCtx } from './schedules'
import { closeNoticeForReceipt, lockNoticeForReceipt } from './transfer-notices/receipt-notice'

// Recording a receipt (payments plan §7, spec *Receipt*, decisions 0042 as amended 9 Dec 2026 and
// 0043). One transaction, in the lock order: the subscription is locked (Sales' lockForMoney)
// BEFORE any receipt or allocation row is read or written, so a KYC verify or the lapse sweep
// meeting it waits and reads this receipt's committed money, never half of it, and a sale the
// sweep lapsed first is refused here. Then: allocation oldest due first, the AML hold, the
// number, the rows, audit, the ledger seam and Sales' onMoneyChanged. The PDF and email go after
// commit (receipt-delivery.ts).

export type RecordCore = {
  receiptId: string
  number: string
  held: boolean
  credit: string
  emailReceipt: boolean
  subscriptionStatus: string
}

export type RecordOptions = { today?: string }

/**
 * Finance slice 14 (plan §5 "Matching"): what a receipt issued from a bank statement line adds.
 * Its snapshot names the statement ("From Wema Bank ··6789 statement · 28 Dec 2026").
 */
export type RecordFrom = {
  statementLine?: { account: string; lineOn: string }
  /** The day the AML cash limits count (the bank's day for a line moved to an open day). */
  cashOn?: string
}

function seamCtxOf(ctx: Pick<ServiceContext, 'organizationId' | 'user'>): SeamCtx {
  return { organizationId: ctx.organizationId, actor: actorOf(ctx) }
}

function checkInput(s: MoneySubscription, input: RecordReceiptParsed, today: string) {
  if (input.method === 'card') {
    throw badRequest(
      'method_not_allowed',
      'Card payments arrive from Paystack. Pick another method.',
    )
  }
  if (input.receivedOn > today) throw badRequest('date_in_future', 'Pick today or an earlier date.')
  if (input.receivedOn < s.subscribedOn) {
    throw badRequest(
      'date_before_subscription',
      `That date is before ${subscriptionRef(s.number)} was created (${auditDateText(s.subscribedOn)}).`,
    )
  }
  if (input.currency !== s.currency) {
    throw conflict(
      'wrong_currency',
      `This plan is in ${s.currency}. Record the ${s.currency} amount; ${input.currency} payments on ${s.currency} plans come later.`,
    )
  }
  if (s.currency === 'NGN' && input.fx) {
    throw badRequest('fx_needed', 'A naira receipt takes no FX rate.')
  }
  if (s.currency !== 'NGN') {
    if (!input.fx) throw badRequest('fx_needed', 'Enter the FX rate and its source.')
    if (input.fx.date > today) throw badRequest('fx_date_invalid', 'Pick today or an earlier date.')
  }
}

/**
 * The account: this organization's (else NOT_FOUND), the sale's company, currency, live and a
 * bank account (a gateway takes only Paystack's own receipts, slice 12; 0119 refuses it too).
 */
async function accountFor(tx: DbOrTx, ctx: ServiceContext, s: MoneySubscription, id: string) {
  const [a] = await tx
    .select({
      id: collectionAccounts.id,
      entityId: collectionAccounts.entityId,
      kind: collectionAccounts.kind,
      currency: collectionAccounts.currency,
      bankName: collectionAccounts.bankName,
      accountNumber: collectionAccounts.accountNumber,
      archivedAt: collectionAccounts.archivedAt,
      entityName: entities.name,
    })
    .from(collectionAccounts)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, collectionAccounts.organizationId),
        eq(entities.id, s.entityId),
      ),
    )
    .where(
      and(eq(collectionAccounts.organizationId, ctx.organizationId), eq(collectionAccounts.id, id)),
    )
  if (!a) throw notFound()
  if (
    a.entityId !== s.entityId ||
    a.currency !== s.currency ||
    a.archivedAt !== null ||
    a.kind !== 'bank'
  ) {
    throw conflict(
      'account_not_company',
      `Pick one of ${a.entityName}'s ${s.currency} accounts for ${subscriptionRef(s.number)}.`,
    )
  }
  return { ...a, accountNumber: bankNumber(a) }
}

/** Same reference (case and spaces ignored) and amount in the company within 90 days. */
async function duplicateOf(
  tx: DbOrTx,
  ctx: ServiceContext,
  s: MoneySubscription,
  input: RecordReceiptParsed,
) {
  if (!input.bankReference) return null
  const [match] = await tx
    .select({ id: receipts.id, number: receipts.number, receivedOn: receipts.receivedOn })
    .from(receipts)
    .where(
      and(
        eq(receipts.organizationId, ctx.organizationId),
        eq(receipts.entityId, s.entityId),
        sql`lower(regexp_replace(${receipts.bankReference}, '\\s', '', 'g')) = ${referenceKey(input.bankReference)}`,
        eq(receipts.amount, input.amount),
        gte(receipts.receivedOn, addDays(input.receivedOn, -DUPLICATE_WINDOW_DAYS)),
        lte(receipts.receivedOn, addDays(input.receivedOn, DUPLICATE_WINDOW_DAYS)),
        ne(receipts.status, 'reversed'),
      ),
    )
    .orderBy(sql`${receipts.receivedOn} desc`)
    .limit(1)
  return match ?? null
}

/** One buyer's cash, one receipt at a time (taken after the buyer's KEY SHARE, before the sale). */
export async function lockBuyerCash(tx: DbOrTx, organizationId: string, contactId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`buyer-cash:${organizationId}:${contactId}`}::text, 0))`,
  )
}

/**
 * Records a receipt against one subscription (finance.create). See the file comment for the
 * order. Returns what the router needs to deliver the PDF after commit.
 */
export async function recordReceipt(
  ctx: ServiceContext,
  input: RecordReceiptParsed,
  options: RecordOptions = {},
): Promise<RecordCore> {
  const today = options.today ?? lagosTodayIso()
  try {
    return await ctx.db.transaction((tx) => recordReceiptIn(tx, ctx, input, today))
  } catch (error) {
    // Two sends of one key on different subscriptions don't share a lock: the index decides.
    if (isUniqueViolation(error, 'receipts_org_request_key_unique')) throw keyReused()
    throw closedOr(error)
  }
}

/**
 * The receipt, inside the caller's transaction (Finance slice 14: a statement line is matched in
 * the same one). The caller maps the errors as recordReceipt does (`closedOr`, the key index).
 * A caller that takes locks first takes them in this order, so the ones here are no-ops.
 */
export async function recordReceiptIn(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: RecordReceiptParsed,
  today: string,
  from: RecordFrom = {},
): Promise<RecordCore> {
  {
    // Scope first (NOT_FOUND outside it), then the lock, then everything else reads committed.
    const scoped = await subscriptionInScope(tx, ctx, input.subscriptionId)
    // The company's posting lock and the project before any row lock (plan §10 Lock rules); the
    // date is checked once a repeat has had its answer.
    await holdBooks(tx, ctx.organizationId, scoped.entityId, scoped.projectId)
    // The receipt row's foreign key to the buyer takes KEY SHARE on buyer_profiles. KYC verify
    // holds the buyer FOR UPDATE and then locks the subscription to activate it, so taking the
    // buyer's share lock only after the subscription would deadlock (found by the receipt + KYC
    // race test). Taking it first keeps both paths buyer → subscription.
    await lockBuyerKey(tx, ctx.organizationId, scoped.contactId)
    // Cash only: one buyer's cash is recorded one at a time, across all their sales, so two
    // receipts landing together can't each read the day's cash without the other and both slip
    // under the AML limit. Still buyer → subscription (decision 0042, amended 13 Dec 2026).
    if (input.method === 'cash') await lockBuyerCash(tx, ctx.organizationId, scoped.contactId)
    const seam = seamCtxOf(ctx)
    await lockForMoney(tx, seam, [input.subscriptionId])
    const repeat = await repeatOf(tx, ctx.organizationId, input)
    if (repeat) return repeat
    const s = await subscriptionNow(tx, ctx.organizationId, input.subscriptionId)
    assertTakesMoney(s)
    // Three ways to get paid B3 (decision 0097): the notice it's recorded from, locked and checked
    // after the sale and before anything is written. Only with the payment page (it made it).
    if (input.transferNoticeId) {
      if (!ctx.features.has('finance.payment_page')) throw notFound()
      const sale = {
        organizationId: ctx.organizationId,
        subscriptionId: s.id,
        saleNumber: s.number,
      }
      await lockNoticeForReceipt(tx, sale, input.transferNoticeId)
    }
    checkInput(s, input, today)
    await assertOpen(tx, {
      organizationId: ctx.organizationId,
      entityId: s.entityId,
      on: input.receivedOn,
    })
    const account = await accountFor(tx, ctx, s, input.collectionAccountId)
    const rows = await scheduleOf(tx, ctx.organizationId, s.id, today)
    const allocation = allocate(allocatable(rows), input.amount)
    if (allocationDigest(allocation) !== input.expectedAllocation) {
      throw conflict(
        'allocation_changed',
        `${subscriptionRef(s.number)} changed while you were recording. Check the allocation and record again.`,
      )
    }
    const duplicate = await duplicateOf(tx, ctx, s, input)
    if (duplicate && input.duplicateOf !== duplicate.id) {
      const number = receiptRef(duplicate.number ?? 0)
      throw conflict(
        'possible_duplicate_receipt',
        `${number} has the same reference and amount, recorded ${auditDateText(duplicate.receivedOn)}.`,
        { receipt: { id: duplicate.id, number, receivedOn: duplicate.receivedOn } },
      )
    }
    const ngn = input.fx ? ngnOrRefuse(input.amount, input.fx.rate) : input.amount
    // Finance slice 7: the rates it cites held FOR SHARE, and the CBN comparison for the trail.
    const cbn = await cbnComparison(tx, ctx, s, input)
    const facts = await factsOf(tx, ctx.organizationId, s)
    const hold = await cashHold(tx, {
      organizationId: ctx.organizationId,
      contactId: s.contactId,
      method: input.method,
      amount: input.amount,
      receivedOn: from.cashOn ?? input.receivedOn,
      payer: facts.buyerKind as PayerKind,
      fx:
        input.fx && s.fxRate
          ? {
              typed: input.fx.rate,
              sale: s.fxRate,
              tolerancePercent: await fxTolerancePercent(tx, seam),
            }
          : null,
    })
    const money = (await subscriptionMoney(tx, ctx.organizationId, [s], today)).get(s.id)
    if (!money) throw notFound()
    const number = await nextNumber(tx, ctx.organizationId, 'receipt')
    const after = moneyAfter(money, rows, allocation, input.amount, today)
    const snapshot = await snapshotOf(
      tx,
      { id: ctx.organizationId, name: ctx.organizationName },
      s,
      facts,
      {
        number,
        receivedOn: input.receivedOn,
        amount: input.amount,
        currency: input.currency,
        amountNgn: ngn,
        fx: input.fx ?? null,
        method: input.method,
        bankReference: input.bankReference ?? null,
        recordedByName: ctx.user.name,
        account,
        allocation,
        after,
        today,
      },
    )
    if (from.statementLine) snapshot.fromStatement = from.statementLine
    const [made] = await tx
      .insert(receipts)
      .values({
        organizationId: ctx.organizationId,
        entityId: s.entityId,
        subscriptionId: s.id,
        contactId: s.contactId,
        kind: 'receipt',
        number,
        receivedOn: input.receivedOn,
        amount: input.amount,
        currency: s.currency,
        fxRate: input.fx?.rate ?? null,
        fxRateSource: input.fx?.source ?? null,
        fxRateDate: input.fx?.date ?? null,
        amountNgn: ngn,
        method: input.method,
        collectionAccountId: account.id,
        bankReference: input.bankReference ?? null,
        note: input.note ?? null,
        status: hold.held ? 'held' : 'recorded',
        heldAt: hold.held ? sql`now()` : null,
        heldRuleId: hold.held ? (hold.rule?.id ?? null) : null,
        holdReason: hold.reason,
        requestKey: input.requestKey ?? null,
        duplicateOfReceiptId: duplicate?.id ?? null,
        recordedByUserId: ctx.user.id,
        snapshot,
      })
      .returning({ id: receipts.id })
    if (!made) throw new Error('receipt insert returned nothing')
    if (allocation.lines.length) {
      await tx.insert(receiptAllocations).values(
        allocation.lines.map((l) => ({
          organizationId: ctx.organizationId,
          receiptId: made.id,
          subscriptionId: s.id,
          scheduleRowId: l.scheduleRowId,
          amount: l.amount,
          currency: s.currency,
        })),
      )
    }
    const ref = receiptRef(number)
    const target = { type: RECEIPT_TARGET, id: made.id, label: ref }
    const base = { subscriptionId: s.id, entityId: s.entityId, projectId: s.projectId }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.receipt.recorded',
      actor: actorOf(ctx),
      target,
      after: {
        amount: moneyText(input.amount, input.currency),
        receivedOn: input.receivedOn,
        method: input.method,
        account: `${account.bankName} ${accountTail(account.accountNumber)}`,
      },
      metadata: {
        ...base,
        amount: input.amount,
        currency: s.currency,
        amountNgn: ngn,
        fxRate: input.fx?.rate ?? null,
        ...cbn,
        rows: allocation.lines.length,
        credit: allocation.credit,
      },
    })
    if (hold.held) {
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'finance.receipt.held',
        actor: actorOf(ctx),
        target,
        metadata: { ...base, ruleId: hold.rule?.id ?? null, reason: hold.reason, amountNgn: ngn },
      })
    }
    if (duplicate) {
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'finance.receipt.duplicate_overridden',
        actor: actorOf(ctx),
        target,
        metadata: { ...base, duplicateOfReceiptId: duplicate.id },
      })
    }
    await ledgerPost(tx, {
      source: 'receipt',
      id: made.id,
      organizationId: ctx.organizationId,
      actor: actorOf(ctx),
    })
    // Decision 0097: the notice it came from, else a waiting one on the sale for this amount when
    // it's a transfer (a statement line's receipt comes through here too).
    const closedNoticeId = await closeNoticeForReceipt(tx, {
      organizationId: ctx.organizationId,
      subscriptionId: s.id,
      saleNumber: s.number,
      amount: input.amount,
      // The plan's currency: checkInput refused any other.
      currency: input.currency,
      method: input.method,
      receiptId: made.id,
      actor: actorOf(ctx),
      noticeId: input.transferNoticeId ?? null,
    })
    // B3b: a transfer receipt for the same amount as a Paystack one on the sale is a Paid twice?.
    await raisePaidTwice(tx, {
      organizationId: ctx.organizationId,
      receiptId: made.id,
      actor: actorOf(ctx),
      closedNoticeId,
    })
    const moved = await onMoneyChanged(tx, seam, [s.id], today)
    const status = moved.completed.length
      ? 'completed'
      : moved.activated.length
        ? 'active'
        : s.status
    return {
      receiptId: made.id,
      number: ref,
      held: hold.held,
      credit: allocation.credit,
      emailReceipt: input.emailReceipt,
      subscriptionStatus: status,
    }
  }
}
