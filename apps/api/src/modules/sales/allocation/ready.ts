import {
  ALLOCATION_LETTER_VERSIONS_MAX,
  type AllocationReasonFacts,
  allocationReason,
  type ConflictReason,
  type ContactKind,
  hasPermission,
  type SubscriptionMoney,
  type SubscriptionStatus,
  type UnitStatus,
} from '@vento/shared'
import { and, eq, isNull, type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts, entities, projects, subscriptions, unitAllocations, units } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { clearedPaidAtLeastSql, overdueSql } from '@/modules/payments/seam'
import { type KycFact, kycFactOf, kycNeed } from '../activation'
import { callName } from '../kyc-read'
import { kycSatisfiedSql, type SourceOfFundsAt } from '../kyc-sql'
import type { SubscriptionRecord } from '../subscription-access'
import { projectBlock } from '../unit-blocks'

// Ready for allocation (slice 6 plan §2, decision 0049): worked out on read, never stored. One
// rule in two forms: `allocationVerdict` over facts the detail and allocate read, and
// `allocationReadySql` for the list chip and Home. A parity test keeps them equal; a new
// condition goes into both, with its fixture row.

export type AllocationFacts = {
  status: SubscriptionStatus
  unitNumber: string
  unitStatus: UnitStatus
  /** A current allocation names the sale or its unit. */
  hasCurrent: boolean
  money: Pick<
    SubscriptionMoney,
    'currency' | 'percentPaid' | 'clearedPercentPaid' | 'held' | 'overdue'
  >
  thresholdPercent: number
  kycNeed: 'not_verified' | 'id_expired' | 'source_of_funds' | null
  buyerName: string
  buyerKind: ContactKind
  /** Null when the reader can't see KYC, so no date is shown. */
  idExpiresOn: string | null
  block: Extract<AllocationReasonFacts, { reason: 'blocked' }> | null
  projectName: string
  termsPlaceholder: boolean
  /** The archived project's or company's name; null while both are open. */
  closedName: string | null
}

function kycReason(f: AllocationFacts): AllocationReasonFacts | null {
  if (!f.kycNeed) return null
  return {
    reason: 'kyc',
    need: f.kycNeed,
    buyerName: f.buyerName,
    callName: callName({ name: f.buyerName, kind: f.buyerKind }),
    idExpiresOn: f.idExpiresOn,
  }
}

/** The first condition that fails, in §2's order, with its copy's facts; null when ready. */
export function allocationVerdict(f: AllocationFacts): AllocationReasonFacts | null {
  if (f.status !== 'active' && f.status !== 'completed') return { reason: 'not_sold' }
  if (f.hasCurrent || f.unitStatus !== 'subscribed') {
    return { reason: 'allocated', unitNumber: f.unitNumber }
  }
  if (f.money.clearedPercentPaid < f.thresholdPercent) {
    // Enough only with the held cash: say so, so someone clears it.
    return f.money.percentPaid >= f.thresholdPercent && f.money.held !== '0.00'
      ? { reason: 'held_cash', held: f.money.held, currency: f.money.currency }
      : {
          reason: 'below_threshold',
          clearedPercentPaid: f.money.clearedPercentPaid,
          thresholdPercent: f.thresholdPercent,
          held: f.money.held !== '0.00',
        }
  }
  const kyc = kycReason(f)
  if (kyc) return kyc
  if (f.money.overdue) {
    return {
      reason: 'overdue',
      amount: f.money.overdue.amount,
      currency: f.money.currency,
      since: f.money.overdue.oldestDueOn,
    }
  }
  if (f.block) return f.block
  if (f.termsPlaceholder) return { reason: 'terms_placeholder', projectName: f.projectName }
  if (f.closedName) return { reason: 'closed', name: f.closedName }
  return null
}

/**
 * Reissue's refusal (review L3): a new letter goes to the buyer, so it waits while KYC isn't
 * satisfied (a flag, an expired ID) or the project or its company is archived. Money, overdue
 * and land don't matter: the allocation already stands.
 */
export function reissueRefusal(f: AllocationFacts): AllocationReasonFacts | null {
  const kyc = kycReason(f)
  if (kyc) return kyc
  if (f.termsPlaceholder) return { reason: 'terms_placeholder', projectName: f.projectName }
  if (f.closedName) return { reason: 'closed', name: f.closedName }
  return null
}

/** Reissue's version cap in words, or null while the newest letter is under it. */
export function reissueCapRefusal(newestVersion: number): string | null {
  return newestVersion >= ALLOCATION_LETTER_VERSIONS_MAX
    ? `This allocation letter has ${ALLOCATION_LETTER_VERSIONS_MAX} versions, the most it can have, so it can't be reissued again.`
    : null
}

const CONFLICT_REASONS = {
  not_sold: 'not_sold',
  allocated: 'already_allocated',
  below_threshold: 'below_threshold',
  held_cash: 'held_cash',
  kyc: 'kyc_not_satisfied',
  overdue: 'overdue',
  blocked: 'sales_blocked',
  terms_placeholder: 'terms_placeholder',
  closed: 'project_archived',
} as const satisfies Record<AllocationReasonFacts['reason'], ConflictReason>

/** Allocate's refusal for a reason: its code (plan §4) and the same words the page shows. */
export function allocationConflict(f: AllocationReasonFacts) {
  return conflict(CONFLICT_REASONS[f.reason], allocationReason(f))
}

type FactsCtx = Pick<ServiceContext, 'organizationId' | 'member' | 'features'>

/**
 * The facts beside money: the unit, any current allocation, the buyer, KYC, the land, the terms
 * and the archived flags, read now (inside allocate's transaction, after its locks).
 */
export async function allocationFactsOf(
  db: DbOrTx,
  ctx: FactsCtx,
  sub: Pick<
    SubscriptionRecord,
    'id' | 'status' | 'unitId' | 'projectId' | 'contactId' | 'contractPriceNgn'
  >,
  money: AllocationFacts['money'],
  thresholdPercent: number,
  today: string,
  known: {
    kyc?: KycFact | null
    kycNeed?: AllocationFacts['kycNeed']
    /** Reissue's checks don't look at the land (the allocation already stands): skip its read. */
    skipBlock?: boolean
  } = {},
): Promise<AllocationFacts> {
  const [row] = await db
    .select({
      unitNumber: units.number,
      unitStatus: units.status,
      projectName: projects.name,
      projectArchived: sql<boolean>`${projects.archivedAt} is not null`,
      entityName: entities.name,
      entityArchived: sql<boolean>`${entities.status} = 'archived'`,
      buyerName: contacts.name,
      buyerKind: contacts.kind,
      termsSet: sql<boolean>`exists (select 1 from project_letter_terms lt
        where lt.organization_id = ${projects.organizationId} and lt.project_id = ${projects.id})`,
      hasCurrent: sql<boolean>`exists (select 1 from unit_allocations ua
        where ua.organization_id = ${units.organizationId}
          and (ua.unit_id = ${units.id} or ua.subscription_id = ${sub.id}::uuid)
          and ua.ended_at is null)`,
    })
    .from(units)
    .innerJoin(
      projects,
      and(eq(projects.organizationId, units.organizationId), eq(projects.id, units.projectId)),
    )
    .innerJoin(
      entities,
      and(eq(entities.organizationId, projects.organizationId), eq(entities.id, projects.entityId)),
    )
    .innerJoin(
      contacts,
      and(eq(contacts.organizationId, units.organizationId), eq(contacts.id, sub.contactId)),
    )
    .where(and(eq(units.organizationId, ctx.organizationId), eq(units.id, sub.unitId)))
  if (!row) throw new Error('allocationFactsOf: the sale has no unit')
  const kyc =
    known.kyc !== undefined ? known.kyc : await kycFactOf(db, ctx.organizationId, sub.contactId)
  const block = known.skipBlock ? null : (await projectBlock(db, ctx, sub.projectId)).block
  const seesKyc = hasPermission(ctx.member.permissions, 'compliance', 'view')
  return {
    status: sub.status,
    unitNumber: row.unitNumber,
    unitStatus: row.unitStatus,
    hasCurrent: row.hasCurrent,
    money,
    thresholdPercent,
    kycNeed:
      known.kycNeed !== undefined
        ? known.kycNeed
        : await kycNeed(db, kyc, sub.contractPriceNgn, today),
    buyerName: row.buyerName,
    buyerKind: row.buyerKind,
    idExpiresOn: seesKyc ? (kyc?.idExpiresOn ?? null) : null,
    block: block
      ? {
          reason: 'blocked',
          encumbranceType: block.encumbranceType,
          parcelName: block.parcelName,
          projectName: row.projectName,
        }
      : null,
    projectName: row.projectName,
    termsPlaceholder: !row.termsSet,
    closedName: row.projectArchived ? row.projectName : row.entityArchived ? row.entityName : null,
  }
}

/** No current allocation names this subscription (the alias `s`). */
function noCurrentSql(s: SQL): SQL {
  return sql`not exists (select 1 from unit_allocations ua
    where ua.organization_id = ${s}.organization_id
      and (ua.subscription_id = ${s}.id or ua.unit_id = ${s}.unit_id) and ua.ended_at is null)`
}

/**
 * The same rule for lists and Home, correlated on `subscriptions` (decision 0049). The cheap
 * conditions (status, unit, terms, archived) come first; the money and KYC fragments after.
 */
export function allocationReadySql(
  today: string,
  thresholdPercent: number,
  sof: SourceOfFundsAt,
): SQL<boolean> {
  const s = sql`${subscriptions}`
  return sql<boolean>`(${s}.status in ('active', 'completed')
    and exists (select 1 from units ru
      where ru.organization_id = ${s}.organization_id and ru.id = ${s}.unit_id
        and ru.status = 'subscribed')
    and ${noCurrentSql(s)}
    and exists (select 1 from projects rp
      join entities re on re.organization_id = rp.organization_id and re.id = rp.entity_id
      where rp.organization_id = ${s}.organization_id and rp.id = ${s}.project_id
        and rp.archived_at is null and re.status <> 'archived')
    and exists (select 1 from project_letter_terms rt
      where rt.organization_id = ${s}.organization_id and rt.project_id = ${s}.project_id)
    and not exists (select 1 from project_parcels lp
      join encumbrances le on le.organization_id = lp.organization_id and le.parcel_id = lp.parcel_id
      where lp.organization_id = ${s}.organization_id and lp.project_id = ${s}.project_id
        and le.status = 'active' and le.blocks_sales)
    and ${kycSatisfiedSql(s, today, sof)}
    and ${clearedPaidAtLeastSql(s, thresholdPercent)}
    and not ${overdueSql(s, today)})`
}

/** A current allocation of this subscription, for the detail. */
export function currentAllocationWhere(organizationId: string, subscriptionId: string): SQL {
  return and(
    eq(unitAllocations.organizationId, organizationId),
    eq(unitAllocations.subscriptionId, subscriptionId),
    isNull(unitAllocations.endedAt),
  ) as SQL
}
