import {
  allocationReason,
  currentScheduleLines,
  Decimal,
  hasPermission,
  lagosTodayIso,
  type listSubscriptionsInput,
  SALES_CONTRACT_VERSIONS_MAX,
  type SalesDocumentKind,
  type SubscriptionAllocation,
  type SubscriptionDetail,
  type SubscriptionMoney,
  type SubscriptionRow,
  subscriptionRef,
} from '@vento/shared'
import { and, asc, desc, eq, ilike, inArray, or, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import {
  approvalRequests,
  contacts,
  entities,
  priceLists,
  projects,
  reservations,
  salesDocuments,
  subscriptionCharges,
  subscriptions,
  unitAllocations,
  units,
  unitTypes,
  users,
} from '@/db/schema'
import { notFound } from '@/lib/errors'
import { pageOffset } from '@/lib/paginate'
import { scheduleOf, subscriptionMoney, subscriptionOverdueSql } from '@/modules/payments/seam'
import { projectScope } from '@/modules/projects/project-access'
import { type KycFact, kycFactOf, kycNeed } from './activation'
import {
  allocationFactsOf,
  allocationReadySql,
  allocationVerdict,
  currentAllocationWhere,
  reissueCapRefusal,
  reissueRefusal,
} from './allocation/ready'
import {
  CONTRACT_OPEN,
  contractFactsOf,
  managesContracts,
  seesContracts,
} from './contracts/contracts-read'
import { discountApprovePlugin, UNIT_SUBJECT } from './discount.approvals'
import { endingState } from './ending/ending-read'
import { sourceOfFundsAt } from './kyc-sql'
import { LETTER_KINDS } from './letter-kinds'
import { maskEmail } from './mask-email'
import { rescheduleStateOf } from './reschedule/reschedule-read'
import { salesRules } from './sales-settings.service'
import { type SubscriptionRecord, subscriptionScope } from './subscription-access'

// Subscriptions list and detail (slice 3 plan §5): scoped by company (entityScope) and project;
// money from payments' read model only (decision 0042). Slice 6: allocation, worked out by the
// shared rule (allocation/ready.ts), and letters by kind.

type ReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

const rowColumns = {
  id: subscriptions.id,
  number: subscriptions.number,
  status: subscriptions.status,
  contactId: subscriptions.contactId,
  buyerName: contacts.name,
  unitId: subscriptions.unitId,
  unitNumber: units.number,
  projectId: subscriptions.projectId,
  projectName: projects.name,
  entityId: subscriptions.entityId,
  currency: subscriptions.currency,
  contractPrice: subscriptions.contractPrice,
  contractPriceNgn: subscriptions.contractPriceNgn,
  subscribedOn: subscriptions.subscribedOn,
  offerValidUntil: subscriptions.offerValidUntil,
  imported: sql<boolean>`${subscriptions.importJobId} is not null`,
  allocated: sql<boolean>`exists (select 1 from unit_allocations ua
    where ua.organization_id = ${subscriptions.organizationId}
      and ua.subscription_id = ${subscriptions.id} and ua.ended_at is null)`,
}

function from(db: DbOrTx) {
  return db
    .select(rowColumns)
    .from(subscriptions)
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, subscriptions.organizationId),
        eq(contacts.id, subscriptions.contactId),
      ),
    )
    .innerJoin(
      units,
      and(
        eq(units.organizationId, subscriptions.organizationId),
        eq(units.id, subscriptions.unitId),
      ),
    )
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, subscriptions.organizationId),
        eq(projects.id, subscriptions.projectId),
      ),
    )
}

type RawRow = Awaited<ReturnType<ReturnType<typeof from>['where']>>[number]

async function toRows(db: DbOrTx, organizationId: string, rows: RawRow[], today: string) {
  const money = await subscriptionMoney(db, organizationId, rows, today)
  return rows.map((r): SubscriptionRow => {
    const m = money.get(r.id)
    return {
      id: r.id,
      number: subscriptionRef(r.number),
      status: r.status,
      buyer: { id: r.contactId, name: r.buyerName },
      unit: { id: r.unitId, number: r.unitNumber },
      project: { id: r.projectId, name: r.projectName },
      entityId: r.entityId,
      currency: r.currency as SubscriptionRow['currency'],
      contractPrice: r.contractPrice,
      contractPriceNgn: r.contractPriceNgn,
      percentPaid: m?.percentPaid ?? 0,
      overdue: Boolean(m?.overdue),
      subscribedOn: r.subscribedOn,
      offerValidUntil: r.offerValidUntil,
      imported: r.imported,
      allocated: r.allocated,
    }
  })
}

async function chipCondition(
  ctx: ReadCtx,
  chip: z.output<typeof listSubscriptionsInput>['chip'],
  today: string,
) {
  const { db, organizationId } = ctx
  switch (chip) {
    case 'offered':
      return eq(subscriptions.status, 'offered')
    case 'active':
      return eq(subscriptions.status, 'active')
    case 'completed':
      return eq(subscriptions.status, 'completed')
    case 'ended':
      return inArray(subscriptions.status, ['lapsed', 'cancelled', 'defaulted'])
    case 'overdue':
      return and(
        inArray(subscriptions.status, ['offered', 'active']),
        subscriptionOverdueSql(today),
      )
    case 'ready_to_allocate': {
      // The threshold and the source-of-funds rule, read once; then the shared rule in SQL.
      const { allocationThresholdPercent } = await salesRules(db, organizationId)
      return allocationReadySql(today, allocationThresholdPercent, await sourceOfFundsAt(db, today))
    }
    case 'refund_due':
      // Refunds are payments' (`finance`): without it the chip lists nothing, whatever is asked.
      return ctx.features.has('finance') ? refundDueSql : sql`false`
    default:
      return undefined
  }
}

/** An ended sale whose refund has something left to pay (the refund row's own sale and company). */
const refundDueSql = sql`exists (
  select 1 from refunds rf
  where rf.organization_id = ${subscriptions.organizationId}
    and rf.subscription_id = ${subscriptions.id}
    and rf.due > coalesce((select sum(p.amount) from refund_payments p
      where p.organization_id = rf.organization_id and p.refund_id = rf.id), 0))`

/** "SUB-0142", "142", a buyer's name or a unit number. */
function searchCondition(q: string | undefined): SQL | undefined {
  if (!q) return undefined
  const digits = q.replace(/^sub-?/i, '')
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  return or(
    /^\d{1,9}$/.test(digits) ? eq(subscriptions.number, Number(digits)) : undefined,
    ilike(contacts.name, like),
    ilike(units.number, like),
  )
}

export async function listSubscriptions(
  ctx: ReadCtx,
  input: z.output<typeof listSubscriptionsInput>,
  today: string = lagosTodayIso(),
) {
  const where = and(
    subscriptionScope(ctx),
    input.projectId ? eq(subscriptions.projectId, input.projectId) : undefined,
    input.entityId ? eq(subscriptions.entityId, input.entityId) : undefined,
    input.contactId ? eq(subscriptions.contactId, input.contactId) : undefined,
    await chipCondition(ctx, input.chip, today),
    searchCondition(input.q),
  )
  const dir = input.dir === 'asc' ? asc : desc
  const order =
    input.sort === 'buyer'
      ? dir(sql`lower(${contacts.name})`)
      : input.sort === 'price'
        ? dir(subscriptions.contractPriceNgn)
        : dir(subscriptions.subscribedOn)
  const { limit, offset } = pageOffset(input)
  const [rows, [count], [waiting], [refunds]] = await runQueries(ctx.db, [
    () =>
      from(ctx.db)
        .where(where)
        .orderBy(order, desc(subscriptions.number))
        .limit(limit)
        .offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(subscriptions)
        .innerJoin(
          contacts,
          and(
            eq(contacts.organizationId, subscriptions.organizationId),
            eq(contacts.id, subscriptions.contactId),
          ),
        )
        .innerJoin(
          units,
          and(
            eq(units.organizationId, subscriptions.organizationId),
            eq(units.id, subscriptions.unitId),
          ),
        )
        .where(where),
    () => waitingApproval(ctx, input),
    () => refundDueCount(ctx, input),
  ])
  return {
    items: await toRows(ctx.db, ctx.organizationId, rows, today),
    page: input.page,
    pageSize: input.pageSize,
    total: count?.n ?? 0,
    waitingApproval: waiting?.n ?? 0,
    refundDue: refunds?.n ?? null,
  }
}

/**
 * The *Refund due* chip's count, in the list's company and project filter: only for Finance view
 * with payments' `finance` (an empty answer otherwise, so the count is null).
 */
async function refundDueCount(
  ctx: ReadCtx,
  input: z.output<typeof listSubscriptionsInput>,
): Promise<{ n: number }[]> {
  if (!ctx.features.has('finance') || !hasPermission(ctx.member.permissions, 'finance', 'view')) {
    return []
  }
  return ctx.db
    .select({ n: sql<number>`count(*)::int` })
    .from(subscriptions)
    .where(
      and(
        subscriptionScope(ctx),
        input.projectId ? eq(subscriptions.projectId, input.projectId) : undefined,
        input.entityId ? eq(subscriptions.entityId, input.entityId) : undefined,
        input.contactId ? eq(subscriptions.contactId, input.contactId) : undefined,
        refundDueSql,
      ),
    )
}

/** Pending discount approvals on units the member can see, in the list's company and project. */
function waitingApproval(ctx: ReadCtx, input: z.output<typeof listSubscriptionsInput>) {
  return ctx.db
    .select({ n: sql<number>`count(*)::int` })
    .from(approvalRequests)
    .innerJoin(
      units,
      and(
        eq(units.organizationId, approvalRequests.organizationId),
        eq(units.id, approvalRequests.subjectId),
      ),
    )
    .innerJoin(
      projects,
      and(eq(projects.organizationId, units.organizationId), eq(projects.id, units.projectId)),
    )
    .where(
      and(
        eq(approvalRequests.organizationId, ctx.organizationId),
        eq(approvalRequests.actionKey, discountApprovePlugin.key),
        eq(approvalRequests.subjectType, UNIT_SUBJECT),
        eq(approvalRequests.status, 'pending'),
        projectScope(ctx),
        input.projectId ? eq(projects.id, input.projectId) : undefined,
        input.entityId ? eq(projects.entityId, input.entityId) : undefined,
      ),
    )
}

/** One subscription as the list shows it (create answers with it). */
export async function subscriptionRowOf(
  ctx: ReadCtx,
  id: string,
  today: string = lagosTodayIso(),
): Promise<SubscriptionRow> {
  const rows = await from(ctx.db).where(and(subscriptionScope(ctx), eq(subscriptions.id, id)))
  const [row] = await toRows(ctx.db, ctx.organizationId, rows, today)
  if (!row) throw notFound()
  return row
}

const agent = alias(users, 'subscription_agent')
const extender = alias(users, 'offer_extender')
const issuer = alias(users, 'letter_issuer')
const holder = alias(users, 'reservation_holder')
const allocator = alias(users, 'allocation_issuer')

type LetterRead = {
  id: string
  kind: SalesDocumentKind
  number: number
  version: number
  status: SubscriptionDetail['letters'][number]['status']
  createdAt: Date
  voidedAt: Date | null
  issuedByName: string
  placeholderTerms: boolean
}

/** Each kind's versions, newest first, numbered by the kind ("LO-0031", "AL-0031"). */
function lettersByKind(rows: readonly LetterRead[]) {
  const out: Record<SalesDocumentKind, SubscriptionDetail['letters']> = {
    letter_of_offer: [],
    allocation_letter: [],
  }
  for (const l of rows) {
    out[l.kind].push({
      id: l.id,
      kind: l.kind,
      number: LETTER_KINDS[l.kind].ref(l.number),
      version: l.version,
      status: l.status,
      issuedAt: l.createdAt.toISOString(),
      issuedByName: l.issuedByName,
      placeholderTerms: l.placeholderTerms,
      voidedAt: l.voidedAt?.toISOString() ?? null,
    })
  }
  return out
}

type CurrentAllocation = {
  source: 'letter' | 'import'
  allocatedOn: string
  letterId: string | null
  percentPaid: number | null
  thresholdPercent: number | null
  byName: string
}

/**
 * Where the sale stands on allocation: allocated, ready, or why not (the shared rule). Once
 * allocated by letter, whether Reissue would refuse, by its own checks (cap, then reissueRefusal),
 * so the page never offers a reissue the procedure turns down.
 */
async function allocationOf(
  ctx: ReadCtx,
  sub: SubscriptionRecord,
  money: SubscriptionMoney,
  kyc: KycFact | null,
  need: Awaited<ReturnType<typeof kycNeed>>,
  current: CurrentAllocation | null,
  /** The newest allocation letter while it's issued (not void). */
  issuedLetter: { version: number } | null,
  today: string,
  /** Sales edit: only then is Reissue's reason worked out (nobody else could reissue). */
  edit: boolean,
): Promise<SubscriptionAllocation> {
  // Only the threshold is read here; the KYC and its need come from the page's own reads.
  const { allocationThresholdPercent: threshold } = await salesRules(ctx.db, ctx.organizationId)
  const base = {
    percentPaid: money.percentPaid,
    clearedPercentPaid: money.clearedPercentPaid,
    thresholdPercent: current?.thresholdPercent ?? threshold,
    allocatedOn: current?.allocatedOn ?? null,
    allocatedByName: current?.byName ?? null,
    source: current?.source ?? null,
    letterId: current?.letterId ?? null,
    allocatedAtPercent: current?.percentPaid ?? null,
    reissueReasonText: null,
  }
  const factsNow = (skipBlock = false) =>
    allocationFactsOf(ctx.db, ctx, sub, money, threshold, today, {
      kyc,
      kycNeed: need,
      skipBlock,
    })
  if (current) {
    if (current.source !== 'letter' || !issuedLetter || !edit) {
      return { ...base, state: 'allocated', reason: null, reasonText: null }
    }
    const cap = reissueCapRefusal(issuedLetter.version)
    const refusal = cap ? null : reissueRefusal(await factsNow(true))
    return {
      ...base,
      state: 'allocated',
      reason: null,
      reasonText: null,
      reissueReasonText: cap ?? (refusal ? allocationReason(refusal) : null),
    }
  }
  // Offers and ended sales aren't for allocation: no reason to show.
  if (sub.status !== 'active' && sub.status !== 'completed') {
    return { ...base, state: 'not_applicable', reason: null, reasonText: null }
  }
  const verdict = allocationVerdict(await factsNow())
  return verdict
    ? { ...base, state: 'not_ready', reason: verdict.reason, reasonText: allocationReason(verdict) }
    : { ...base, state: 'ready', reason: null, reasonText: null }
}

const KYC_NEED_WORDS = {
  not_verified: 'KYC not verified',
  id_expired: 'ID expired',
  source_of_funds: 'KYC: source of funds needed',
} as const

/** The subscription's page (sales.view): facts, price lines, checklist, money, schedule, letters. */
export async function getSubscription(
  ctx: ReadCtx,
  id: string,
  today: string = lagosTodayIso(),
): Promise<SubscriptionDetail> {
  const [base] = await from(ctx.db).where(and(subscriptionScope(ctx), eq(subscriptions.id, id)))
  if (!base) throw notFound()
  const [[s], charges, allLetters, holds, schedule, kyc, [current], contract] = await runQueries(
    ctx.db,
    [
      () =>
        ctx.db
          .select({
            sub: subscriptions,
            entityName: entities.name,
            unitTypeName: unitTypes.name,
            agentName: agent.name,
            extenderName: extender.name,
            priceListName: priceLists.name,
            // Masked below: only "a•••@example.com" leaves the server.
            buyerEmail: contacts.email,
          })
          .from(subscriptions)
          .innerJoin(
            entities,
            and(
              eq(entities.organizationId, subscriptions.organizationId),
              eq(entities.id, subscriptions.entityId),
            ),
          )
          .innerJoin(
            units,
            and(
              eq(units.organizationId, subscriptions.organizationId),
              eq(units.id, subscriptions.unitId),
            ),
          )
          .innerJoin(
            unitTypes,
            and(
              eq(unitTypes.organizationId, units.organizationId),
              eq(unitTypes.id, units.unitTypeId),
            ),
          )
          .innerJoin(
            contacts,
            and(
              eq(contacts.organizationId, subscriptions.organizationId),
              eq(contacts.id, subscriptions.contactId),
            ),
          )
          // An imported sale has no price list (decision 0048).
          .leftJoin(
            priceLists,
            and(
              eq(priceLists.organizationId, subscriptions.organizationId),
              eq(priceLists.id, subscriptions.priceListId),
            ),
          )
          .innerJoin(agent, eq(agent.id, subscriptions.salesAgentUserId))
          .leftJoin(extender, eq(extender.id, subscriptions.offerExtendedByUserId))
          .where(
            and(eq(subscriptions.organizationId, ctx.organizationId), eq(subscriptions.id, id)),
          ),
      () =>
        ctx.db
          .select()
          .from(subscriptionCharges)
          .where(
            and(
              eq(subscriptionCharges.organizationId, ctx.organizationId),
              eq(subscriptionCharges.subscriptionId, id),
            ),
          )
          .orderBy(subscriptionCharges.position),
      () =>
        ctx.db
          .select({
            id: salesDocuments.id,
            kind: salesDocuments.kind,
            number: salesDocuments.number,
            version: salesDocuments.version,
            status: salesDocuments.status,
            createdAt: salesDocuments.createdAt,
            voidedAt: salesDocuments.voidedAt,
            issuedByName: issuer.name,
            // The flag only, not the whole snapshot.
            placeholderTerms: sql<boolean>`coalesce((${salesDocuments.snapshot}->'terms'->>'isPlaceholder')::boolean, true)`,
          })
          .from(salesDocuments)
          .innerJoin(issuer, eq(issuer.id, salesDocuments.issuedByUserId))
          .where(
            and(
              eq(salesDocuments.organizationId, ctx.organizationId),
              eq(salesDocuments.subscriptionId, id),
            ),
          )
          .orderBy(desc(salesDocuments.version)),
      () =>
        ctx.db
          .select({
            id: reservations.id,
            status: reservations.status,
            heldUntil: reservations.heldUntil,
            createdByName: holder.name,
          })
          .from(reservations)
          .innerJoin(holder, eq(holder.id, reservations.createdByUserId))
          .where(
            and(
              eq(reservations.organizationId, ctx.organizationId),
              eq(reservations.unitId, base.unitId),
              eq(reservations.contactId, base.contactId),
            ),
          )
          .orderBy(desc(reservations.createdAt)),
      () => scheduleOf(ctx.db, ctx.organizationId, id, today),
      () => kycFactOf(ctx.db, ctx.organizationId, base.contactId),
      () =>
        ctx.db
          .select({
            source: unitAllocations.source,
            allocatedOn: unitAllocations.allocatedOn,
            letterId: unitAllocations.letterDocumentId,
            percentPaid: unitAllocations.percentPaid,
            thresholdPercent: unitAllocations.thresholdPercent,
            byName: allocator.name,
          })
          .from(unitAllocations)
          .innerJoin(allocator, eq(allocator.id, unitAllocations.allocatedByUserId))
          .where(currentAllocationWhere(ctx.organizationId, id)),
      () => contractFactsOf(ctx.db, ctx.organizationId, id),
    ],
  )
  if (!s) throw notFound()
  const sub = s.sub
  const [row] = await toRows(ctx.db, ctx.organizationId, [base], today)
  const money = (await subscriptionMoney(ctx.db, ctx.organizationId, [sub], today)).get(sub.id)
  if (!row || !money) throw notFound()
  const [{ ending, pendingEnd }, reschedules] = await runQueries(ctx.db, [
    () => endingState(ctx.db, ctx, sub.id),
    () => rescheduleStateOf(ctx.db, ctx, sub.id),
  ])
  // Once the sale ended nothing waits on it (the request expires when next decided). Reschedules
  // are a Finance feature: without it neither the request nor the count shows (security L2).
  const finance = ctx.features.has('finance')
  const pendingReschedule = ending || !finance ? null : reschedules.pendingReschedule
  const seesKyc = hasPermission(ctx.member.permissions, 'compliance', 'view')
  const need = await kycNeed(ctx.db, kyc, sub.contractPriceNgn, today)
  const edit = hasPermission(ctx.member.permissions, 'sales', 'edit')
  const create = hasPermission(ctx.member.permissions, 'sales', 'create')
  const seesContract = seesContracts(ctx.member)
  const letters = lettersByKind(allLetters)
  const live = letters.letter_of_offer.find((l) => l.status !== 'superseded')
  const liveAllocation = letters.allocation_letter.find((l) => l.status !== 'superseded')
  const issuedAllocation = liveAllocation?.status === 'issued' ? liveAllocation : null
  const allocation = await allocationOf(
    ctx,
    sub,
    money,
    kyc,
    need,
    current ?? null,
    issuedAllocation,
    today,
    edit,
  )
  const warnings: string[] = []
  if (current?.percentPaid != null && money.clearedPercentPaid < current.percentPaid) {
    warnings.push(
      `Allocated at ${current.percentPaid}% paid; now ${money.clearedPercentPaid}% paid.`,
    )
  }
  if (sub.status === 'active' && !money.depositPaid) {
    warnings.push(`Deposit no longer covered on ${subscriptionRef(sub.number)}`)
  }
  if (sub.status === 'offered' && sub.offerValidUntil < today && money.received !== '0.00') {
    warnings.push('Offer ended · part of the deposit received. Extend the offer.')
  }
  return {
    ...row,
    entityName: s.entityName,
    unitTypeName: s.unitTypeName,
    salesAgentName: s.agentName,
    // The import transaction made it, so its creation day is the import's (Lagos).
    importedOn: sub.importJobId ? lagosTodayIso(sub.createdAt) : null,
    buyer: { ...row.buyer, emailMasked: maskEmail(s.buyerEmail) },
    lines: {
      priceListName: s.priceListName,
      listPrice: sub.listPrice,
      discountAmount: sub.discountAmount,
      discountPercentEntered: sub.discountPercentEntered,
      discountReason: sub.discountReason,
      discountNote: sub.discountNote,
      discountBasis: sub.discountBasis,
      planName: sub.planName,
      planChangePercent: sub.planPriceChangePercent,
      planChangeAmount: sub.planPriceChangeAmount,
      contractPriceNgn: sub.contractPriceNgn,
      contractPrice: sub.contractPrice,
      fx:
        sub.fxRate && sub.fxRateSource && sub.fxRateDate
          ? { rate: sub.fxRate, source: sub.fxRateSource, date: sub.fxRateDate }
          : null,
    },
    charges: charges.map((c) => ({
      name: c.name,
      amount: c.amount,
      amountNgn: c.amountNgn,
      due: c.due,
    })),
    plan: {
      depositAmount: sub.depositAmount,
      months: sub.months,
      firstInstalmentOn: sub.firstInstalmentOn,
    },
    offer: {
      validUntil: sub.offerValidUntil,
      firstUntil: sub.offerFirstUntil,
      extension:
        sub.offerExtendedAt && sub.offerExtensionReason
          ? {
              at: sub.offerExtendedAt.toISOString(),
              byName: s.extenderName ?? 'Someone',
              reason: sub.offerExtensionReason,
            }
          : null,
    },
    activatedAt: sub.activatedAt?.toISOString() ?? null,
    lapsedAt: sub.lapsedAt?.toISOString() ?? null,
    checklist: {
      depositReceived: money.depositPaid,
      kycVerified: need === null,
      kycNeed: seesKyc && need ? KYC_NEED_WORDS[need] : null,
    },
    money,
    // Rows a reschedule replaced show under *Earlier schedules*, not here (decision 0053).
    schedule: currentScheduleLines(schedule),
    letters: letters.letter_of_offer,
    allocationLetters: letters.allocation_letter,
    allocation,
    contract: seesContract ? { current: contract.current, versions: contract.versions } : null,
    contractOnFile: contract.current?.versionNo ?? null,
    reservations: holds.map((h) => ({
      id: h.id,
      status: h.status,
      heldUntil: h.heldUntil.toISOString(),
      createdByName: h.createdByName,
    })),
    ending,
    pendingEnd,
    pendingReschedule,
    rescheduled: finance ? reschedules.rescheduled : null,
    version: sub.version,
    can: {
      extendOffer: edit && sub.status === 'offered',
      shareLetter: Boolean(live),
      emailLetter: create && live?.status === 'issued',
      shareAllocationLetter: Boolean(liveAllocation),
      emailAllocationLetter: create && liveAllocation?.status === 'issued',
      allocate: edit && allocation.state === 'ready',
      // Exactly when reissueAllocation would run (apart from races): allocationOf applied its checks.
      reissueAllocation:
        edit &&
        allocation.source === 'letter' &&
        issuedAllocation !== null &&
        allocation.reissueReasonText === null,
      uploadContract:
        edit &&
        CONTRACT_OPEN.includes(sub.status) &&
        contract.highestNo < SALES_CONTRACT_VERSIONS_MAX,
      seeContract: seesContract,
      removeContract: managesContracts(ctx.member) && contract.versions > 0,
      // Owners and admins see removed versions, even when every version is removed.
      seeRemovedContracts: seesContract && managesContracts(ctx.member),
      // Blockers (held cash, a waiting reversal) show in the sheet with their sentence.
      cancel: edit && (sub.status === 'offered' || sub.status === 'active') && !pendingEnd,
      markDefaulted: edit && sub.status === 'active' && money.overdue !== null && !pendingEnd,
      // Held cash, a waiting reversal, nothing but fees left: the sheet says so (spec *Blockers*).
      reschedule:
        edit &&
        ctx.features.has('finance') &&
        sub.status === 'active' &&
        !pendingEnd &&
        !pendingReschedule &&
        new Decimal(money.balance).gt(0),
    },
    warnings,
  }
}
