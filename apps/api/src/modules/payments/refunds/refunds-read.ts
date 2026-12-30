import {
  accountTail,
  type Currency,
  Decimal,
  hasPermission,
  lagosTodayIso,
  type RefundPayment,
  type RefundSummary,
  refundStatus,
  toMoneyString,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { assertModulePermission } from '@/access/assert-permission'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts, refundPayments, refunds, users } from '@/db/schema'
import { subscriptionInScope } from '../receipt-access'

// Reading a sale's refund (Sales slice 7 plan §5): the frozen quote, each payment Finance recorded
// (oldest first) and what is left. Sales view or Finance view may read it (spec: "Sales view and
// Finance view"), within the sale's company and project; NOT_FOUND outside it.

export type RefundReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>

type RefundRow = typeof refunds.$inferSelect

/** Sales view or Finance view: either reads a sale's money. FORBIDDEN otherwise. */
export async function assertCanSeeRefunds(ctx: RefundReadCtx): Promise<void> {
  const p = ctx.member.permissions
  if (hasPermission(p, 'sales', 'view') || hasPermission(p, 'finance', 'view')) return
  await assertModulePermission(ctx, 'finance', 'view', 'see refunds')
}

async function paymentsOf(db: DbOrTx, r: RefundRow): Promise<RefundPayment[]> {
  const rows = await db
    .select({
      p: refundPayments,
      kind: collectionAccounts.kind,
      bankName: collectionAccounts.bankName,
      accountName: collectionAccounts.accountName,
      accountNumber: collectionAccounts.accountNumber,
      by: users.name,
    })
    .from(refundPayments)
    .innerJoin(
      collectionAccounts,
      and(
        eq(collectionAccounts.organizationId, refundPayments.organizationId),
        eq(collectionAccounts.id, refundPayments.collectionAccountId),
      ),
    )
    .innerJoin(users, eq(users.id, refundPayments.recordedByUserId))
    .where(
      and(eq(refundPayments.organizationId, r.organizationId), eq(refundPayments.refundId, r.id)),
    )
    .orderBy(asc(refundPayments.paidOn), asc(refundPayments.id))
  return rows.map(({ p, kind, bankName, accountName, accountNumber, by }) => ({
    id: p.id,
    paidOn: p.paidOn,
    amount: p.amount,
    currency: p.currency as Currency,
    amountNgn: p.amountNgn,
    fx:
      p.fxRate && p.fxRateSource && p.fxRateDate
        ? { rate: p.fxRate, source: p.fxRateSource, date: p.fxRateDate }
        : null,
    fxRateOff: p.fxRateOff,
    account: {
      id: p.collectionAccountId,
      bankName: kind === 'gateway' ? accountName : bankName,
      accountTail: accountNumber ? accountTail(accountNumber) : '',
    },
    bankReference: p.bankReference,
    note: p.note,
    recordedByName: by,
    recordedAt: p.createdAt.toISOString(),
  }))
}

/** The summary of one refund row (already in scope). */
export async function summaryOf(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'member'>,
  r: RefundRow,
): Promise<RefundSummary> {
  const payments = await paymentsOf(db, r)
  const refunded = payments.reduce((s, p) => s.plus(p.amount), new Decimal(0))
  return {
    id: r.id,
    subscriptionId: r.subscriptionId,
    currency: r.currency as Currency,
    received: r.received,
    termsPercent: r.termsPercent,
    clause: r.termsClause,
    kept: r.kept,
    due: r.due,
    changeReason: r.changeReason,
    refunded: toMoneyString(refunded),
    outstanding: toMoneyString(Decimal.max(0, new Decimal(r.due).minus(refunded))),
    status: refundStatus(r.due, refunded.toFixed(2)),
    recordedOn: lagosTodayIso(r.createdAt),
    payments,
    can: { recordPayment: hasPermission(ctx.member.permissions, 'finance', 'create') },
  }
}

/** A sale's refund, or null when it has none. NOT_FOUND outside the member's scope. */
export async function refundForSubscription(
  ctx: RefundReadCtx,
  subscriptionId: string,
): Promise<RefundSummary | null> {
  await assertCanSeeRefunds(ctx)
  const sale = await subscriptionInScope(ctx.db, ctx, subscriptionId)
  const [r] = await ctx.db
    .select()
    .from(refunds)
    .where(and(eq(refunds.organizationId, ctx.organizationId), eq(refunds.subscriptionId, sale.id)))
  return r ? summaryOf(ctx.db, ctx, r) : null
}
