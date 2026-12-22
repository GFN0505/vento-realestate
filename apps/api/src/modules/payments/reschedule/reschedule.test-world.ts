import {
  amountNgn,
  buildReschedule,
  type Currency,
  Decimal,
  foreignAmount,
  type RescheduleResult,
  subscriptionRef,
} from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  approvalDecisions,
  approvalRequests,
  priceListCharges,
  receiptAllocations,
  scheduleReschedules,
  scheduleRows,
  subscriptions,
} from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { saleInput } from '@/modules/sales/subscriptions.test-world'
import { createMember, type TestUser } from '@/test/factories'
import { subscriptionMoney } from '../money-read'
import { refundsWorld } from '../refunds/refunds.test-world'
import { applyRescheduleRows } from './apply-rows'
import { type RescheduleFacts, rescheduleFacts } from './facts'

// The reschedule tests' world (Sales slice 8 plan §8, PR 2): the refunds world (receipts, Wema
// and GBP accounts, Victoria Gardens Phase 2) plus what the approval's execute will do, written
// directly: PR 3's request and decide don't exist yet, so `reschedule` builds the request at its
// last step with an approve decision (what 0087's flow guard checks), writes the record, applies
// the rows and moves with the real seam writer, and fires the deferred guards as commit would.
// PR 3 can swap `reschedule` for request + decide and keep the rest.
//
// Adaeze's A-02 at ₦85,000,000.00 on 24 months: deposit ₦25,500,000.00, then 23 × ₦2,479,167.00
// and ₦2,479,159.00. `partPaid` pays the deposit, then the receipts given, oldest due first.

export const INSTALMENT = '2479167.00'

/** The at-commit guards, by name: `checkNow` fires them without committing. */
const DEFERRED = sql.raw(
  'schedule_rows_balance, receipt_allocations_fit, schedule_reschedules_rows, receipts_reversal_recorded',
)

type ChargeSpec = { name: string; amount: string; due: 'with_deposit' | 'with_last_instalment' }

export type RescheduleOptions = {
  months: number
  nextDueOn: string
  /** Defaults to Grace (Sales); the approval by Aisha (Finance). */
  maker?: { user: TestUser; member: { id: string } }
}

export async function rescheduleWorld(db: DbOrTx) {
  const w = await refundsWorld(db)
  // Bola records nothing, so she can approve reversals of Tunde's receipts beside Aisha.
  const bola = await createMember(db, w.org, { role: 'finance', name: 'Bola Ade' })
  // Receipt reversals need their rule (Finance); made once, so a test's savepoints can't lose it.
  await w.reverseRule()
  let charges: ChargeSpec[] = []

  /** Fires the deferred guards now (the test's transaction never commits). */
  const checkNow = async () => {
    await db.execute(sql`set constraints ${DEFERRED} immediate`)
    await db.execute(sql`set constraints ${DEFERRED} deferred`)
  }

  /** Victoria Gardens' list carries these fixed charges from now on (test-only, raw insert). */
  const addCharges = async (list: ChargeSpec[]) => {
    await db.execute(sql`set local session_replication_role = replica`)
    await db.insert(priceListCharges).values(
      list.map((c, i) => ({
        organizationId: w.org.id,
        priceListId: w.list.id,
        position: charges.length + i + 1,
        name: c.name,
        basis: 'fixed' as const,
        amount: c.amount,
        due: c.due,
      })),
    )
    await db.execute(sql`set local session_replication_role = origin`)
    charges = [...charges, ...list]
  }

  /** Forgets the charges `addCharges` added, after a savepoint that wrote them rolled back. */
  const forgetCharges = () => {
    charges = []
  }

  /** An offered sale on 24 months (or `months`), with the list's charges; GBP at `fx`. */
  const offer = async (
    unit: string,
    o: { fx?: string; months?: number; depositPercent?: string } = {},
  ) => {
    const out = await w.client(w.grace.user).client.sales.subscriptions.create(
      saleInput({
        unitId: await w.unitId(unit),
        contactId: w.adaeze.id,
        priceListId: w.list.id,
        listPrice: unit === 'A-01' ? '90000000.00' : '85000000.00',
        plan: w.plan24,
        emailLetter: false,
        ...(o.months !== undefined && { months: o.months }),
        ...(o.depositPercent && { depositPercent: o.depositPercent }),
        charges: charges.map((c) => ({
          label: c.name,
          amount: o.fx ? foreignAmount(c.amount, o.fx) : c.amount,
          due: c.due,
        })),
        ...(o.fx && {
          currency: 'GBP' as const,
          fx: { rate: o.fx, source: 'cbn_official' as const, date: TODAY },
        }),
      }),
    )
    if (out.status !== 'created') throw new Error('expected created')
    return out.subscription.id
  }

  const moneyOf = async (id: string) => {
    const s = await w.saleOf(id)
    const m = (await subscriptionMoney(db, w.org.id, [s], TODAY)).get(id)
    if (!m) throw new Error('no money')
    return m
  }

  /** Records `amount` on the sale as Tunde (Wema, or the GBP account for a pound sale). */
  const pay = async (id: string, amount: string) => {
    const s = await w.saleOf(id)
    const fx = s.fxRate
      ? {
          currency: 'GBP' as const,
          account: w.vgGbp,
          fx: { rate: s.fxRate, source: 'cbn_official' as const, date: TODAY },
          method: 'foreign_transfer' as const,
        }
      : {}
    const out = await w.record(w.tunde.user, id, amount, { email: false, ...fx })
    // Its own commit in production: the deferred fit check runs now, on the rows as they are.
    await checkNow()
    return out.receipt.id
  }

  /** An active sale with its deposit paid, then each of `amounts` recorded in turn. */
  const partPaid = async (unit: string, amounts: readonly string[], o: { fx?: string } = {}) => {
    const sub = await offer(unit, o)
    const deposit = (await moneyOf(sub)).depositAmount
    const depositReceipt = await pay(sub, deposit)
    const receiptIds: string[] = []
    for (const a of amounts) receiptIds.push(await pay(sub, a))
    return { sub, depositReceipt, receiptIds }
  }

  /**
   * The request the approval's last step would leave: `sales.schedule.reschedule` on the sale, at
   * its last step with Aisha's approve decision, asked by the maker, with the payload fields 0087
   * compares. Returns its id.
   */
  const approvedRequest = async (
    subscriptionId: string,
    p: {
      fromVersion: number
      months: number
      nextDueOn: string
      received: string
      balance: string
    },
    maker: { user: TestUser; member: { id: string } } = w.grace,
    /** Guard tests: another action, or no decision yet. */
    o: { actionKey?: string; decided?: boolean } = {},
  ) => {
    const [r] = await db
      .insert(approvalRequests)
      .values({
        organizationId: w.org.id,
        actionKey: o.actionKey ?? 'sales.schedule.reschedule',
        module: 'sales',
        subjectType: 'subscription',
        subjectId: subscriptionId,
        payload: {
          subscriptionId,
          fromVersion: p.fromVersion,
          inputs: { months: p.months, nextDueOn: p.nextDueOn, reason: 'more_time' },
          money: { received: p.received, balance: p.balance },
        },
        summary: {},
        reason: 'Buyer asked for more time',
        makerMemberId: maker.member.id,
        makerUserId: maker.user.id,
        makerName: maker.user.name,
        stepCount: 1,
        currentStep: 1,
        policy: 'test',
        expiresAt: new Date(Date.now() + 86_400_000),
      })
      .returning({ id: approvalRequests.id })
    if (!r) throw new Error('no request')
    if (o.decided === false) return r.id
    await db.insert(approvalDecisions).values({
      organizationId: w.org.id,
      requestId: r.id,
      position: 1,
      memberId: w.aisha.member.id,
      userId: w.aisha.user.id,
      memberName: 'Aisha Bello',
      decision: 'approve',
    })
    return r.id
  }

  /** The reschedule record's values from the facts and the built rows (PR 3's execute writes it). */
  const recordValues = async (
    id: string,
    facts: RescheduleFacts,
    built: RescheduleResult,
    o: RescheduleOptions,
    requestId: string,
  ) => {
    const s = await w.saleOf(id)
    if (!built.totals) throw new Error('no totals')
    const balance = built.totals.balance
    const instalments = facts.lines.filter((l) => l.kind === 'instalment')
    return {
      organizationId: w.org.id,
      entityId: s.entityId,
      subscriptionId: id,
      fromVersion: facts.revisions.count + 1,
      toVersion: facts.revisions.count + 2,
      months: o.months,
      nextDueOn: o.nextDueOn,
      reason: 'more_time' as const,
      note: 'Buyer asked for more time',
      currency: s.currency,
      received: facts.received,
      balance,
      amountNgn: s.fxRate ? amountNgn(balance, s.fxRate) : balance,
      fxRate: s.fxRate,
      replacedMonths: instalments.length,
      replacedFirstDueOn: instalments[0]?.dueOn ?? null,
      rowsBefore: facts.lines,
      rowsAfter: built.rows,
      requestedByUserId: (o.maker ?? w.grace).user.id,
      approvalRequestId: requestId,
      approvedBy: [{ name: 'Aisha Bello', position: 1 }],
    }
  }

  /** The seam's view of a sale (`ScheduleSubscription`). */
  const saleSub = async (id: string) => {
    const s = await w.saleOf(id)
    return { id, entityId: s.entityId, projectId: s.projectId, number: subscriptionRef(s.number) }
  }

  /**
   * The first half of the approval's execute: the sale locked, its facts, the rows rebuilt and the
   * request at its last step. Guard tests stop here and write the rest themselves.
   */
  const prepare = async (id: string, o: RescheduleOptions) => {
    const s = await w.saleOf(id)
    await db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(eq(subscriptions.id, id))
      .for('update')
    const facts = await rescheduleFacts(db, w.seam, { id }, TODAY)
    const built = buildReschedule({
      lines: facts.lines,
      currency: s.currency as Currency,
      ngnRate: s.fxRate,
      months: o.months,
      nextDueOn: o.nextDueOn,
      today: TODAY,
    })
    if (!built.totals)
      throw new Error(`no reschedule: ${built.refusal ?? built.errors[0]?.message}`)
    const requestId = await approvedRequest(
      id,
      {
        fromVersion: facts.revisions.count + 1,
        ...o,
        received: facts.received,
        balance: built.totals.balance,
      },
      o.maker,
    )
    const values = await recordValues(id, facts, built, o, requestId)
    return { facts, built, requestId, values }
  }

  /**
   * What the approval's execute does (PR 3), in this transaction: `prepare`, the record, the rows
   * voided and inserted, the allocations moved; then the request approved and the deferred guards
   * fired, as commit would.
   */
  const reschedule = async (id: string, o: RescheduleOptions) => {
    const { facts, built, requestId, values } = await prepare(id, o)
    const [r] = await db
      .insert(scheduleReschedules)
      .values(values)
      .returning({ id: scheduleReschedules.id })
    if (!r) throw new Error('no reschedule')
    const applied = await applyRescheduleRows(db, w.seam, await saleSub(id), {
      rescheduleId: r.id,
      rows: built.rows,
      voidIds: facts.voidIds,
      moves: facts.moves,
    })
    await db
      .update(approvalRequests)
      .set({ status: 'approved', decidedAt: new Date() })
      .where(eq(approvalRequests.id, requestId))
    await checkNow()
    return { rescheduleId: r.id, requestId, facts, built, applied }
  }

  /** Every row of the sale, by position, with the reschedule's columns. */
  const rows = (id: string) =>
    db
      .select()
      .from(scheduleRows)
      .where(and(eq(scheduleRows.organizationId, w.org.id), eq(scheduleRows.subscriptionId, id)))
      .orderBy(asc(scheduleRows.position))

  const allocations = (id: string) =>
    db
      .select()
      .from(receiptAllocations)
      .where(
        and(
          eq(receiptAllocations.organizationId, w.org.id),
          eq(receiptAllocations.subscriptionId, id),
        ),
      )
      .orderBy(asc(receiptAllocations.createdAt), asc(receiptAllocations.id))

  /** Moves every row of the sale by `days` (test-only), e.g. to make a row overdue. */
  const shift = async (id: string, days: number) => {
    await db.execute(sql`set local session_replication_role = replica`)
    await db.execute(sql`update schedule_rows set due_on = due_on + ${days}::int
      where organization_id = ${w.org.id} and subscription_id = ${id}`)
    await db.execute(sql`set local session_replication_role = origin`)
  }

  /** Reverses a receipt through the real approval: asked by the owner, approved by Bola. */
  const reverse = async (receiptId: string) => {
    const out = await w.client(w.org.owner).client.finance.receipts.reverse({
      id: receiptId,
      reason: 'recalled_by_bank',
      note: 'Recalled by the bank',
    })
    if (out.status !== 'pending') throw new Error('expected a reversal request')
    await w.client(bola.user).client.approvals.decide({
      requestId: out.requestId,
      decision: 'approve',
    })
    await checkNow()
    return out.requestId
  }

  /** Σ of the amounts, exact. */
  const total = (amounts: readonly string[]) =>
    amounts.reduce((s, a) => s.plus(a), new Decimal(0)).toFixed(2)

  return {
    ...w,
    bola,
    checkNow,
    addCharges,
    forgetCharges,
    offer,
    moneyOf,
    pay,
    partPaid,
    approvedRequest,
    recordValues,
    saleSub,
    prepare,
    reschedule,
    rows,
    allocations,
    shift,
    reverse,
    total,
  }
}

export type RescheduleWorld = Awaited<ReturnType<typeof rescheduleWorld>>
