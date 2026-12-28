import {
  type CreateSubscriptionOutput,
  type CreateSubscriptionParsed,
  chargeAmount,
  contractPrice,
  Decimal,
  discountAmount,
  foreignAmount,
  idExpired,
  lagosTodayIso,
  moneyText,
  offerValidUntil,
  type ScheduleResult,
  withinDiscountLimit,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { requestOrRun } from '@/approvals/engine'
import { approvalMetadata, type ExecuteMeta, RAN_AT_ONCE } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import {
  buyerKyc,
  priceListCharges,
  projects,
  reservations,
  subscriptionCharges,
  subscriptions,
  units,
} from '@/db/schema'
import { type Mailer, sendAll } from '@/email/mailer'
import { nextNumber } from '@/lib/counters'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { holdCitedRate } from '@/modules/ledger/seam'
import {
  checkedSchedule,
  createSchedule,
  planSchedule,
  saleScheduleInput,
  templateForSale,
} from '@/modules/payments/seam'
import { projectScope } from '@/modules/projects/project-access'
import { buyerArchivedConflict, loadBuyer } from './buyer-access'
import { type DiscountPayload, discountApprovePlugin } from './discount.approvals'
import { fxCheck } from './fx-check'
import { assertUnderHoldLimit } from './hold-limit'
import { deliverLetter, type LetterDelivery } from './letter-delivery'
import { issueLetter, letterSnapshot } from './letters'
import { assertPriced, assertUnitFree, type SaleStart, startSale } from './sale-ready'
import { salesRules } from './sales-settings.service'
import {
  RESERVATION_TARGET,
  scheduleSubOf,
  seamCtxOf,
  subscriptionTarget,
} from './subscription-access'
import { subscriptionRowOf } from './subscriptions-read'

// Create a subscription (slice 3 plan §2, §4): one writer, `createSubscriptionCore`, used by the
// router (a discount within the limit, or none) and by the discount plug-in's execute after
// approval. Everything a sale takes is checked again here under the unit's lock: the current
// list and price, the hold, the land block, the project and company, the plan template (read from
// the database, never the request) and the schedule's digest.

type Ctx = ServiceContext
export type At = { now: Date; today: string }

export const nowAt = (): At => {
  const now = new Date()
  return { now, today: lagosTodayIso(now) }
}

export async function unitProjectId(tx: DbOrTx, ctx: Ctx, unitId: string): Promise<string> {
  const [row] = await tx
    .select({ projectId: units.projectId })
    .from(units)
    .innerJoin(
      projects,
      and(eq(projects.organizationId, units.organizationId), eq(projects.id, units.projectId)),
    )
    .where(and(projectScope(ctx), eq(units.id, unitId)))
  if (!row) throw notFound()
  return row.projectId
}

/** "Prices changed: A-14 is now ₦92,000,000.00. Check the price and create again." */
function pricesChanged(unitNumber: string, listPrice: string) {
  return conflict(
    'prices_changed',
    `Prices changed: ${unitNumber} is now ${moneyText(listPrice, 'NGN')}. Check the price and create again.`,
    { newListPrice: listPrice },
  )
}

/** The current list matches what the flow showed: same list, same price for the unit. */
export function assertSamePrice(
  start: SaleStart,
  input: Pick<CreateSubscriptionParsed, 'priceListId' | 'listPrice'>,
) {
  const { listId, listPrice } = assertPriced(start)
  if (listId !== input.priceListId || !new Decimal(listPrice).eq(input.listPrice)) {
    throw pricesChanged(start.unit.number, listPrice)
  }
  return { listId, listPrice }
}

/** The discount in naira, refused above (or at) the list price. */
export function discountOf(listPrice: string, input: CreateSubscriptionParsed): string {
  const d = discountAmount(listPrice, input.discount)
  if (new Decimal(d).gte(listPrice)) {
    throw badRequest('discount_above_list', "The discount can't be the whole list price or more.")
  }
  return d
}

type Built = {
  lines: ReturnType<typeof contractPrice>
  contract: string
  charges: {
    name: string
    basis: 'fixed' | 'percent'
    percent: string | null
    amountNgn: string
    amount: string
    due: 'with_deposit' | 'with_last_instalment'
  }[]
  schedule: ScheduleResult
  scheduleInput: ReturnType<typeof saleScheduleInput>['input']
  offerValidUntil: string
  template: Awaited<ReturnType<typeof templateForSale>>
}

/**
 * The sale's figures from the server's own reads: the list's charges, the stored template's limits
 * and price change, the offer date. `digestOn` is the day the person saw the schedule (an
 * approval decided later checks the digest against that day's dates, then moves them to today).
 */
async function buildSale(
  tx: DbOrTx,
  ctx: Ctx,
  start: SaleStart,
  input: CreateSubscriptionParsed,
  listId: string,
  listPrice: string,
  discount: string,
  at: { today: string; digestOn: string },
): Promise<Built> {
  const template = await templateForSale(tx, ctx, start.project.id, input.plan.templateId)
  const lines = contractPrice({
    listPrice,
    discountAmount: discount,
    planChangePercent: template.priceChangePercent,
  })
  if (new Decimal(lines.contractPriceNgn).lte(0)) {
    throw badRequest('discount_above_list', "The discount can't be the whole list price or more.")
  }
  const rate = input.fx?.rate ?? null
  if (input.currency !== 'NGN' && !rate)
    throw badRequest('fx_needed', 'Enter the FX rate and its source.')
  if (input.fx && input.fx.date > at.today) {
    throw badRequest('fx_date_invalid', "The rate's date can't be in the future.")
  }
  const inCurrency = (ngn: string) => (rate ? foreignAmount(ngn, rate) : ngn)
  const listCharges = await tx
    .select()
    .from(priceListCharges)
    .where(
      and(
        eq(priceListCharges.organizationId, ctx.organizationId),
        eq(priceListCharges.priceListId, listId),
      ),
    )
    .orderBy(priceListCharges.position)
  const charges = listCharges.map((c) => {
    const amountNgn = chargeAmount(c, listPrice)
    return {
      name: c.name,
      basis: c.basis,
      percent: c.percent,
      amountNgn,
      amount: inCurrency(amountNgn),
      due: c.due,
    }
  })
  const contract = inCurrency(lines.contractPriceNgn)
  const { offerDays } = await salesRules(tx, ctx.organizationId)
  const scheduleFor = (day: string, first: string | null | undefined) =>
    saleScheduleInput(template, {
      contractPrice: contract,
      currency: input.currency,
      ngnRate: rate,
      deposit: input.plan.deposit,
      months: input.plan.months,
      depositDueOn: offerValidUntil(day, offerDays),
      firstInstalmentOn: first,
      charges: charges.map((c) => ({ label: c.name, amount: c.amount, due: c.due })),
    }).input
  const seen = scheduleFor(at.digestOn, input.plan.firstInstalmentOn)
  let built = planSchedule(seen, input.scheduleDigest)
  let scheduleInput = seen
  if (at.digestOn !== at.today) {
    // Approved on a later day: the offer runs from today. A first instalment that would no longer
    // fall after the new deposit date moves to its default (a month after it).
    const due = offerValidUntil(at.today, offerDays)
    const first = input.plan.firstInstalmentOn
    const keep = first && first > due ? first : null
    scheduleInput = scheduleFor(at.today, keep)
    built = checkedSchedule(scheduleInput)
  }
  return {
    lines,
    contract,
    charges,
    schedule: built,
    scheduleInput,
    offerValidUntil: scheduleInput.depositDueOn,
    template,
  }
}

export type CoreResult = {
  subscriptionId: string
  letterId: string
  emailLetter: boolean
}

/**
 * The one writer of a subscription. `meta` says how it came to run (at once, or approved), and
 * `digestOn` the day the person saw the schedule. Returns ids for the after-commit work.
 */
export async function createSubscriptionCore(
  tx: DbOrTx,
  ctx: Ctx,
  input: CreateSubscriptionParsed,
  meta: ExecuteMeta,
  at: At & { digestOn: string },
): Promise<CoreResult> {
  const projectId = await unitProjectId(tx, ctx, input.unitId)
  const start = await startSale(tx, ctx, projectId, input.unitId, at)
  const hold = await assertUnitFree(tx, ctx, start, input.contactId, {
    ownHoldOk: true,
    now: at.now,
  })
  if (hold?.approvalRequestId && hold.approvalRequestId !== meta.approvalRequestId) {
    throw conflict(
      'discount_pending',
      `A discount on ${start.unit.number} is waiting for approval. Wait for the decision.`,
    )
  }
  const { listId, listPrice } = assertSamePrice(start, input)
  const buyer = await loadBuyer(tx, ctx, input.contactId, { lock: 'share' })
  if (buyer.archivedAt) throw buyerArchivedConflict(buyer.name)
  const discount = discountOf(listPrice, input)
  const { discountLimitPercent } = await salesRules(tx, ctx.organizationId)
  const within = withinDiscountLimit(listPrice, discount, discountLimitPercent)
  const basis = new Decimal(discount).isZero()
    ? 'none'
    : within
      ? 'within_limit'
      : meta.approvalRequestId
        ? 'approved'
        : 'no_rule'
  const sale = await buildSale(tx, ctx, start, input, listId, listPrice, discount, at)
  const totals = sale.schedule.totals
  if (!totals) throw new Error('createSubscriptionCore: a built schedule has totals')
  const number = await nextNumber(tx, ctx.organizationId, 'subscription')
  // The listed rate it copies stays put until this commits (decision 0077).
  await holdCitedRate(tx, ctx.organizationId, input.fx && { currency: input.currency, ...input.fx })
  const [sub] = await tx
    .insert(subscriptions)
    .values({
      organizationId: ctx.organizationId,
      entityId: start.project.entityId,
      projectId: start.project.id,
      unitId: start.unit.id,
      contactId: buyer.id,
      number,
      salesAgentUserId: ctx.user.id,
      subscribedOn: at.today,
      offerValidUntil: sale.offerValidUntil,
      offerFirstUntil: sale.offerValidUntil,
      priceListId: listId,
      listPrice,
      discountAmount: discount,
      discountPercentEntered: input.discount?.kind === 'percent' ? input.discount.value : null,
      discountReason: input.discount?.reason ?? null,
      discountNote: input.discount?.note ?? null,
      discountBasis: basis,
      discountApprovalRequestId: basis === 'approved' ? meta.approvalRequestId : null,
      planTemplateId: sale.template.id,
      planName: sale.template.name,
      planPriceChangePercent: sale.lines.planChangePercent,
      planPriceChangeAmount: sale.lines.planChangeAmount,
      depositMinPercent: sale.template.depositMinPercent,
      planMaxMonths: sale.template.maxMonths,
      depositAmount: totals.deposit,
      months: totals.months,
      firstInstalmentOn: totals.firstInstalmentOn,
      contractPriceNgn: sale.lines.contractPriceNgn,
      currency: input.currency,
      contractPrice: sale.contract,
      fxRate: input.fx?.rate ?? null,
      fxRateSource: input.fx?.source ?? null,
      fxRateDate: input.fx?.date ?? null,
    })
    .returning()
  if (!sub) throw new Error('subscription insert failed')
  const chargeRows = sale.charges.length
    ? await tx
        .insert(subscriptionCharges)
        .values(
          sale.charges.map((c, i) => ({
            organizationId: ctx.organizationId,
            subscriptionId: sub.id,
            position: i + 1,
            name: c.name,
            basis: c.basis,
            percent: c.basis === 'percent' ? c.percent : null,
            amountNgn: c.amountNgn,
            currency: input.currency,
            amount: c.amount,
            due: c.due,
          })),
        )
        .returning({ id: subscriptionCharges.id, position: subscriptionCharges.position })
    : []
  const chargeIds = [...chargeRows].sort((a, b) => a.position - b.position).map((c) => c.id)
  const seam = seamCtxOf(ctx)
  await createSchedule(tx, seam, scheduleSubOf(sub), {
    input: sale.scheduleInput,
    digest: sale.schedule.digest,
    chargeIds,
  })
  const projectMeta = {
    projectId: start.project.id,
    entityId: start.project.entityId,
    unitId: start.unit.id,
  }
  if (hold) {
    await tx
      .update(reservations)
      .set({
        status: 'converted',
        subscriptionId: sub.id,
        endedAt: at.now,
        endedByUserId: ctx.user.id,
        version: sql`${reservations.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(reservations.organizationId, ctx.organizationId), eq(reservations.id, hold.id)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.reservation.converted',
      actor: actorOf(ctx),
      target: { type: RESERVATION_TARGET, id: hold.id, label: `Unit ${start.unit.number}` },
      metadata: { ...projectMeta, subscriptionId: sub.id },
    })
  }
  await tx
    .update(units)
    .set({ status: 'reserved', updatedAt: sql`now()` })
    .where(
      and(
        eq(units.organizationId, ctx.organizationId),
        eq(units.id, start.unit.id),
        eq(units.status, 'available'),
      ),
    )
  await reopenExpiredKyc(tx, ctx, buyer, at.today, sub.id)
  const letterNumber = await nextNumber(tx, ctx.organizationId, 'letter_of_offer')
  const snapshot = await letterSnapshot(
    tx,
    seam,
    sub,
    { number: letterNumber, version: 1, issuedOn: at.today, issuedByName: ctx.user.name },
    { rows: sale.schedule.rows, total: totals.total, totalNgn: totals.totalNgn },
  )
  const letter = await issueLetter(
    tx,
    { ...seam, userId: ctx.user.id },
    sub,
    'letter_of_offer',
    snapshot,
    { number: letterNumber, version: 1 },
  )
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.subscription.created',
    actor: actorOf(ctx),
    target: subscriptionTarget(sub),
    after: {
      listPrice,
      discountAmount: discount,
      discountBasis: basis,
      planName: sale.template.name,
      planChangePercent: sale.lines.planChangePercent,
      contractPriceNgn: sale.lines.contractPriceNgn,
      currency: input.currency,
      contractPrice: sale.contract,
      fxRate: input.fx?.rate ?? null,
      fxRateSource: input.fx?.source ?? null,
      fxRateDate: input.fx?.date ?? null,
      depositAmount: totals.deposit,
      months: totals.months,
      offerValidUntil: sale.offerValidUntil,
    },
    metadata: { ...projectMeta, contactId: buyer.id, ...approvalMetadata(meta) },
  })
  return { subscriptionId: sub.id, letterId: letter.id, emailLetter: input.emailLetter }
}

/** A verified buyer whose ID has expired by today goes back to pending (spec), with an event. */
async function reopenExpiredKyc(
  tx: DbOrTx,
  ctx: Ctx,
  buyer: { id: string; name: string },
  today: string,
  subscriptionId: string,
) {
  const [k] = await tx
    .select({ status: buyerKyc.status, idExpiresOn: buyerKyc.idExpiresOn })
    .from(buyerKyc)
    .where(and(eq(buyerKyc.organizationId, ctx.organizationId), eq(buyerKyc.contactId, buyer.id)))
    .for('update')
  if (k?.status !== 'verified' || !idExpired(k.idExpiresOn, today)) return
  await tx
    .update(buyerKyc)
    .set({ status: 'pending', version: sql`${buyerKyc.version} + 1`, updatedAt: sql`now()` })
    .where(and(eq(buyerKyc.organizationId, ctx.organizationId), eq(buyerKyc.contactId, buyer.id)))
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.kyc.reopened',
    actor: actorOf(ctx),
    target: { type: 'buyer', id: buyer.id, label: buyer.name },
    metadata: { reason: 'id_expired', subscriptionId },
  })
}

/**
 * Holds the unit for the buyer while a discount waits (approval hold): the buyer's own active hold
 * gets the request, else a new hold is made with it. The sweep leaves it alone; the plug-in's
 * `released` lets it go.
 */
async function holdForApproval(
  tx: DbOrTx,
  ctx: Ctx,
  start: SaleStart,
  contactId: string,
  holdId: string | null,
  requestId: string,
  now: Date,
) {
  if (holdId) {
    await tx
      .update(reservations)
      .set({
        approvalRequestId: requestId,
        version: sql`${reservations.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(reservations.organizationId, ctx.organizationId), eq(reservations.id, holdId)))
    return
  }
  await assertUnderHoldLimit(tx, ctx, now)
  const { holdHours } = await salesRules(tx, ctx.organizationId)
  const [row] = await tx
    .insert(reservations)
    .values({
      organizationId: ctx.organizationId,
      projectId: start.project.id,
      unitId: start.unit.id,
      contactId,
      heldUntil: new Date(now.getTime() + holdHours * 3_600_000),
      createdByUserId: ctx.user.id,
      approvalRequestId: requestId,
    })
    .returning({ id: reservations.id })
  await tx
    .update(units)
    .set({ status: 'reserved', updatedAt: sql`now()` })
    .where(and(eq(units.organizationId, ctx.organizationId), eq(units.id, start.unit.id)))
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.reservation.created',
    actor: actorOf(ctx),
    target: { type: RESERVATION_TARGET, id: row?.id ?? null, label: `Unit ${start.unit.number}` },
    metadata: {
      projectId: start.project.id,
      entityId: start.project.entityId,
      unitId: start.unit.id,
      contactId,
      approvalRequestId: requestId,
    },
  })
}

/**
 * New subscription (sales.create). Within the limit (or no discount): created at once. Above it:
 * the engine asks for approval and the unit is held for the buyer meanwhile; or, with no rule,
 * it's created at once (`no_rule`). The letter is rendered and emailed after commit; a failed
 * email never undoes the sale.
 */
export async function createSubscription(
  ctx: Ctx,
  input: CreateSubscriptionParsed,
  deps: { mailer: Mailer },
  at: At = nowAt(),
): Promise<CreateSubscriptionOutput> {
  const outcome = await ctx.db.transaction(async (tx) => {
    const projectId = await unitProjectId(tx, ctx, input.unitId)
    const start = await startSale(tx, ctx, projectId, input.unitId, at)
    const hold = await assertUnitFree(tx, ctx, start, input.contactId, {
      ownHoldOk: true,
      now: at.now,
    })
    if (hold?.approvalRequestId) {
      throw conflict(
        'discount_pending',
        `A discount on ${start.unit.number} is waiting for approval. Wait for the decision.`,
      )
    }
    const { listPrice } = assertSamePrice(start, input)
    const discount = discountOf(listPrice, input)
    const { discountLimitPercent, fxTolerancePercent } = await salesRules(tx, ctx.organizationId)
    // Decision A: a rate far off the last one needs the same approval as a big discount.
    const fx = await fxCheck(tx, ctx.organizationId, input, fxTolerancePercent)
    if (withinDiscountLimit(listPrice, discount, discountLimitPercent) && fx?.within !== false) {
      const core = await createSubscriptionCore(tx, ctx, input, RAN_AT_ONCE, {
        ...at,
        digestOn: at.today,
      })
      return { kind: 'created' as const, core }
    }
    const payload: DiscountPayload = { input, requestedOn: at.today }
    const result = await requestOrRun(tx, ctx, discountApprovePlugin, {
      payload,
      reason: input.approvalReason ?? null,
    })
    if (result.ran) return { kind: 'created' as const, core: result.result.core }
    await holdForApproval(
      tx,
      ctx,
      start,
      input.contactId,
      hold?.id ?? null,
      result.requestId,
      at.now,
    )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.discount.requested',
      actor: actorOf(ctx),
      target: { type: 'unit', id: start.unit.id, label: `Unit ${start.unit.number}` },
      after: {
        discountAmount: discount,
        listPrice,
        ...(fx && !fx.within && { fxRate: input.fx?.rate, lastFxRate: fx.lastRate }),
      },
      metadata: {
        projectId: start.project.id,
        entityId: start.project.entityId,
        approvalRequestId: result.requestId,
        contactId: input.contactId,
      },
    })
    return { kind: 'pending' as const, result }
  })
  if (outcome.kind === 'pending') {
    await sendAll(deps.mailer, outcome.result.emails)
    return {
      status: 'pending_approval',
      requestId: outcome.result.requestId,
      notice: outcome.result.notice,
      waitingOn: outcome.result.waitingOn,
    }
  }
  const delivery: LetterDelivery = await deliverLetter(
    ctx,
    deps.mailer,
    'letter_of_offer',
    outcome.core,
  )
  return {
    status: 'created',
    subscription: await subscriptionRowOf(ctx, outcome.core.subscriptionId, at.today),
    letter: { id: outcome.core.letterId, number: delivery.number, emailed: delivery.emailed },
  }
}
