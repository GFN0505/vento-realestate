import {
  accountTail,
  auditDateText,
  type Currency,
  Decimal,
  moneyText,
  type RecordRefundPaymentParsed,
  subscriptionRef,
  toMoneyString,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import {
  collectionAccounts,
  entities,
  refundPayments,
  refunds,
  subscriptionEndings,
  subscriptions,
} from '@/db/schema'
import { bankNumber } from '@/lib/collection-accounts'
import { badRequest, conflict, isGuardViolation, isUniqueViolation, notFound } from '@/lib/errors'
import { lagosIsoDate } from '@/lib/format'
import { recordAudit } from '@/modules/audit/audit.service'
import { assertOpen, holdBooks, holdCitedRate } from '@/modules/ledger/seam'
import { fxTolerancePercent } from '@/modules/sales/seam'
import { ngnOrRefuse, rateOff } from '../aml-cash'
import { closedOr, ledgerPost } from '../ledger-seam'
import { moneyScope } from '../receipt-access'

// Record refund payment (Sales slice 7 plan §5, payments spec *Refund quote and refunds*): Finance
// records money paid back after the bank has paid it (refunds aren't paid through Vento). One
// transaction under the refund row's lock (refund payments lock nothing else, decision 0042's
// order; the company's posting lock comes first): what is left, the account, the date (open in
// the company's books, 0057) and the rate are checked, the row written, audited with ids and
// amounts only, and the ledger seam told. A foreign payment stores its own rate, source and date
// and its naira figure, and is flagged when its rate is further from the sale's than the
// organization's tolerance (the rule receipts use). No email goes to the buyer. Reversing a
// refund payment is a follow-up.

export type RecordedRefundPayment = { paymentId: string; refundId: string; subscriptionId: string }

/** `endedOn`: the first day a refund can be paid back (0085): see lockedRefund. */
type Sale = { number: number; endedOn: string; fxRate: string | null; projectId: string }

function keyReused() {
  return conflict(
    'request_key_reused',
    'This was already used to record another refund payment. Open Record refund payment again.',
  )
}

const overDue = (outstanding: string, currency: Currency) =>
  conflict('over_due', `Only ${moneyText(outstanding, currency)} is still due.`)

/** The refund in scope, locked (NOT_FOUND outside scope), with its sale's facts. */
async function lockedRefund(tx: DbOrTx, ctx: ServiceContext, refundId: string) {
  const [found] = await tx
    .select({ id: refunds.id, entityId: refunds.entityId, projectId: subscriptions.projectId })
    .from(refunds)
    .innerJoin(
      subscriptions,
      and(
        eq(subscriptions.organizationId, refunds.organizationId),
        eq(subscriptions.id, refunds.subscriptionId),
      ),
    )
    .where(and(moneyScope(ctx), eq(refunds.id, refundId)))
  if (!found) throw notFound()
  // The company's posting lock and the project before the refund's row lock (plan §10).
  await holdBooks(tx, ctx.organizationId, found.entityId, found.projectId)
  const [r] = await tx
    .select()
    .from(refunds)
    .where(and(eq(refunds.organizationId, ctx.organizationId), eq(refunds.id, found.id)))
    .for('update')
  if (!r) throw notFound()
  const [sale] = await tx
    .select({
      number: subscriptions.number,
      endedOn: subscriptionEndings.endedOn,
      recordedAt: subscriptionEndings.createdAt,
      fxRate: subscriptions.fxRate,
      projectId: subscriptions.projectId,
    })
    .from(subscriptions)
    .innerJoin(
      subscriptionEndings,
      and(
        eq(subscriptionEndings.organizationId, subscriptions.organizationId),
        eq(subscriptionEndings.id, r.endingId),
      ),
    )
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        eq(subscriptions.id, r.subscriptionId),
      ),
    )
  if (!sale) throw notFound()
  // The later of the day the ending took effect and the Lagos day it was recorded (0085).
  const recordedOn = lagosIsoDate(sale.recordedAt)
  // ISO dates compare as text, so the later one sorts last.
  const from = [recordedOn, sale.endedOn].sort()[1] ?? sale.endedOn
  return {
    refund: r,
    sale: { number: sale.number, endedOn: from, fxRate: sale.fxRate, projectId: sale.projectId },
  }
}

/** A repeat of the same key returns the first payment; anything else on it is refused. */
async function repeatOf(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: RecordRefundPaymentParsed,
): Promise<RecordedRefundPayment | null> {
  const [p] = await tx
    .select()
    .from(refundPayments)
    .where(
      and(
        eq(refundPayments.organizationId, ctx.organizationId),
        eq(refundPayments.requestKey, input.requestKey),
      ),
    )
  if (!p) return null
  const same =
    p.refundId === input.refundId &&
    new Decimal(p.amount).eq(input.amount) &&
    p.collectionAccountId === input.collectionAccountId &&
    p.paidOn === input.paidOn
  if (!same) throw keyReused()
  return { paymentId: p.id, refundId: p.refundId, subscriptionId: p.subscriptionId }
}

function checkInput(
  refund: { currency: string },
  sale: Sale,
  input: RecordRefundPaymentParsed,
  today: string,
) {
  if (input.paidOn > today) throw badRequest('paid_on', 'Pick today or an earlier date.')
  if (input.paidOn < sale.endedOn) {
    throw badRequest(
      'paid_on',
      `Pick ${auditDateText(sale.endedOn)} or later: ${subscriptionRef(sale.number)} ended then.`,
    )
  }
  if (refund.currency === 'NGN' && input.fx) {
    throw badRequest('fx_needed', 'A naira refund takes no FX rate.')
  }
  if (refund.currency !== 'NGN') {
    if (!input.fx) throw badRequest('fx_needed', 'Enter the FX rate and its source.')
    if (input.fx.date > today) throw badRequest('fx_date_invalid', 'Pick today or an earlier date.')
  }
}

/** The refund company's live account in the refund's currency; `account_unavailable` otherwise. */
async function accountFor(
  tx: DbOrTx,
  ctx: ServiceContext,
  refund: { entityId: string; currency: string },
  id: string,
) {
  const [a] = await tx
    .select({
      id: collectionAccounts.id,
      entityId: collectionAccounts.entityId,
      kind: collectionAccounts.kind,
      currency: collectionAccounts.currency,
      bankName: collectionAccounts.bankName,
      accountNumber: collectionAccounts.accountNumber,
      archivedAt: collectionAccounts.archivedAt,
    })
    .from(collectionAccounts)
    .where(
      and(eq(collectionAccounts.organizationId, ctx.organizationId), eq(collectionAccounts.id, id)),
    )
  if (
    !a ||
    a.entityId !== refund.entityId ||
    a.currency !== refund.currency ||
    a.archivedAt !== null ||
    // A refund is paid from a bank account, never from Paystack's balance (0119 too).
    a.kind !== 'bank'
  ) {
    const [company] = await tx
      .select({ name: entities.name })
      .from(entities)
      .where(and(eq(entities.organizationId, ctx.organizationId), eq(entities.id, refund.entityId)))
    throw conflict(
      'account_unavailable',
      `Pick one of ${company?.name ?? 'the company'}'s ${refund.currency} accounts.`,
    )
  }
  return { ...a, accountNumber: bankNumber(a) }
}

async function paidSoFar(tx: DbOrTx, ctx: ServiceContext, refundId: string): Promise<Decimal> {
  const [row] = await tx
    .select({ paid: sql<string>`coalesce(sum(${refundPayments.amount}), 0)::text` })
    .from(refundPayments)
    .where(
      and(
        eq(refundPayments.organizationId, ctx.organizationId),
        eq(refundPayments.refundId, refundId),
      ),
    )
  return new Decimal(row?.paid ?? '0')
}

async function record(
  ctx: ServiceContext,
  input: RecordRefundPaymentParsed,
  today: string,
): Promise<RecordedRefundPayment> {
  return ctx.db.transaction(async (tx) => {
    const { refund, sale } = await lockedRefund(tx, ctx, input.refundId)
    const repeat = await repeatOf(tx, ctx, input)
    if (repeat) return repeat
    checkInput(refund, sale, input, today)
    await assertOpen(tx, {
      organizationId: ctx.organizationId,
      entityId: refund.entityId,
      on: input.paidOn,
    })
    const currency = refund.currency as Currency
    const account = await accountFor(tx, ctx, refund, input.collectionAccountId)
    const outstanding = new Decimal(refund.due).minus(await paidSoFar(tx, ctx, refund.id))
    if (new Decimal(input.amount).gt(outstanding)) {
      throw overDue(toMoneyString(Decimal.max(0, outstanding)), currency)
    }
    const ngn = input.fx ? ngnOrRefuse(input.amount, input.fx.rate) : input.amount
    // Flagged, never refused: the bank has already paid (owner to confirm).
    const fxRateOff =
      input.fx && sale.fxRate
        ? rateOff({
            typed: input.fx.rate,
            sale: sale.fxRate,
            tolerancePercent: await fxTolerancePercent(tx, ctx),
          })
        : false
    // The listed rate it copies stays put until this commits (decision 0077).
    await holdCitedRate(tx, ctx.organizationId, input.fx && { currency, ...input.fx })
    const [made] = await tx
      .insert(refundPayments)
      .values({
        organizationId: ctx.organizationId,
        entityId: refund.entityId,
        refundId: refund.id,
        subscriptionId: refund.subscriptionId,
        paidOn: input.paidOn,
        amount: input.amount,
        currency: refund.currency,
        fxRate: input.fx?.rate ?? null,
        fxRateSource: input.fx?.source ?? null,
        fxRateDate: input.fx?.date ?? null,
        amountNgn: ngn,
        fxRateOff,
        collectionAccountId: account.id,
        bankReference: input.bankReference ?? null,
        note: input.note ?? null,
        recordedByUserId: ctx.user.id,
        requestKey: input.requestKey,
      })
      .returning({ id: refundPayments.id })
    if (!made) throw new Error('refund payment insert returned nothing')
    const left = outstanding.minus(input.amount)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.refund.payment_recorded',
      actor: actorOf(ctx),
      target: {
        type: 'subscription',
        id: refund.subscriptionId,
        label: subscriptionRef(sale.number),
      },
      after: {
        amount: moneyText(input.amount, currency),
        paidOn: input.paidOn,
        account: `${account.bankName} ${accountTail(account.accountNumber)}`,
        left: moneyText(left, currency),
      },
      metadata: {
        refundId: refund.id,
        paymentId: made.id,
        subscriptionId: refund.subscriptionId,
        entityId: refund.entityId,
        projectId: sale.projectId,
        amount: input.amount,
        currency: refund.currency,
        amountNgn: ngn,
        fxRate: input.fx?.rate ?? null,
        fxRateOff,
        collectionAccountId: account.id,
      },
    })
    await ledgerPost(tx, {
      source: 'refund_payment',
      id: made.id,
      organizationId: ctx.organizationId,
      actor: actorOf(ctx),
    })
    return { paymentId: made.id, refundId: refund.id, subscriptionId: refund.subscriptionId }
  })
}

export async function recordRefundPayment(
  ctx: ServiceContext,
  input: RecordRefundPaymentParsed,
  today: string,
): Promise<RecordedRefundPayment> {
  try {
    return await record(ctx, input, today)
  } catch (error) {
    // Two sends of one key on different refunds don't share a lock: the index decides.
    if (isUniqueViolation(error, 'refund_payments_org_request_key_unique')) throw keyReused()
    // The service checks under the same lock first; this maps a forgotten path to the same words.
    if (isGuardViolation(error, 'refund_payments_fit')) {
      throw conflict('over_due', 'This is more than is still due. Check the refund and try again.')
    }
    throw closedOr(error)
  }
}
