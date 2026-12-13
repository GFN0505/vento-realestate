import {
  type Currency,
  chargeAmount,
  Decimal,
  ENCUMBRANCE_LABELS,
  hasPermission,
  idExpired,
  lagosTodayIso,
  offerValidUntil,
  type SubscriptionDraft,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import {
  buyerKyc,
  contacts,
  entities,
  priceListCharges,
  priceLists,
  projects,
  reservations,
  units,
  unitTypes,
  users,
} from '@/db/schema'
import { notFound } from '@/lib/errors'
import { offeredOnProject } from '@/modules/payments/seam'
import { projectScope } from '@/modules/projects/project-access'
import { findRuleOn } from '@/platform/statutory'
import { loadBuyer } from './buyer-access'
import { currentListIdSql, unitPriceOnSql } from './price-sql'
import { salesRules } from './sales-settings.service'
import { projectBlock } from './unit-blocks'

// The New subscription flow's one read (slice 3 plan §5): the unit, its current list and price,
// the list's charges, the plans offered, the limits, the buyer and the last FX rates. Nothing is
// locked; create checks everything again under the unit's lock.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

const EURO = new Set(['AT', 'BE', 'DE', 'ES', 'FI', 'FR', 'IE', 'IT', 'LU', 'NL', 'PT'])

/** A diaspora buyer's usual currency, from their country. */
function currencyFor(country: string | null): Currency {
  if (country === 'GB') return 'GBP'
  if (country === 'US') return 'USD'
  if (country && EURO.has(country)) return 'EUR'
  return 'NGN'
}

/** "a•••@example.com": enough to recognise, not to read. */
function maskEmail(email: string | null): string | null {
  if (!email) return null
  const [user = '', domain = ''] = email.split('@')
  return `${user.slice(0, 1)}•••@${domain}`
}

async function lastRates(ctx: Ctx): Promise<SubscriptionDraft['lastRates']> {
  const { rows } = await ctx.db.execute<{
    currency: 'USD' | 'GBP' | 'EUR'
    rate: string
    source: 'cbn_official' | 'bank' | 'manual'
    date: string
  }>(sql`
    select distinct on (s.currency) s.currency, s.fx_rate::text as rate,
      s.fx_rate_source::text as source, s.fx_rate_date::text as date
    from subscriptions s
    where s.organization_id = ${ctx.organizationId} and s.fx_rate is not null
    order by s.currency, s.created_at desc`)
  return Object.fromEntries(
    rows.map((r) => [r.currency, { rate: r.rate, source: r.source, date: r.date }]),
  )
}

export async function subscriptionDraft(
  ctx: Ctx,
  input: { unitId: string; contactId?: string | null },
  today: string = lagosTodayIso(),
): Promise<SubscriptionDraft> {
  const listId = currentListIdSql(today, units.organizationId, units.projectId)
  const [u] = await ctx.db
    .select({
      id: units.id,
      number: units.number,
      status: units.status,
      archivedAt: units.archivedAt,
      typeName: unitTypes.name,
      projectId: projects.id,
      projectName: projects.name,
      projectArchived: sql<boolean>`${projects.archivedAt} is not null`,
      entityId: entities.id,
      entityName: entities.name,
      entityArchived: sql<boolean>`${entities.status} = 'archived'`,
      listId: sql<string | null>`${listId}`,
      listPrice: unitPriceOnSql(listId),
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
      unitTypes,
      and(eq(unitTypes.organizationId, units.organizationId), eq(unitTypes.id, units.unitTypeId)),
    )
    .where(and(projectScope(ctx), eq(units.id, input.unitId)))
  if (!u) throw notFound()
  const [list] = u.listId
    ? await ctx.db
        .select({ id: priceLists.id, name: priceLists.name, since: priceLists.effectiveFrom })
        .from(priceLists)
        .where(and(eq(priceLists.organizationId, ctx.organizationId), eq(priceLists.id, u.listId)))
    : []
  const charges =
    list && u.listPrice
      ? await ctx.db
          .select()
          .from(priceListCharges)
          .where(
            and(
              eq(priceListCharges.organizationId, ctx.organizationId),
              eq(priceListCharges.priceListId, list.id),
            ),
          )
          .orderBy(priceListCharges.position)
      : []
  const rules = await salesRules(ctx.db, ctx.organizationId)
  const plans = await offeredOnProject(ctx.db, ctx, u.projectId)
  const [hold] = await ctx.db
    .select({
      contactId: reservations.contactId,
      name: contacts.name,
      until: reservations.heldUntil,
      byName: users.name,
    })
    .from(reservations)
    .innerJoin(users, eq(users.id, reservations.createdByUserId))
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, reservations.organizationId),
        eq(contacts.id, reservations.contactId),
      ),
    )
    .where(
      and(
        eq(reservations.organizationId, ctx.organizationId),
        eq(reservations.unitId, u.id),
        eq(reservations.status, 'active'),
      ),
    )
  const heldForOther = hold && hold.contactId !== input.contactId ? hold : null
  const buyer = input.contactId ? await buyerOf(ctx, input.contactId, today) : null
  const sofRule = await findRuleOn(ctx.db, 'aml.source_of_funds_threshold', today)
  const block = await projectBlock(ctx.db, ctx, u.projectId)
  const ownHold = Boolean(hold && hold.contactId === input.contactId)
  const refusal = refusalOf(u, block, heldForOther !== null, ownHold)
  return {
    unit: {
      id: u.id,
      number: u.number,
      typeName: u.typeName,
      projectId: u.projectId,
      projectName: u.projectName,
      entityId: u.entityId,
      entityName: u.entityName,
    },
    priceList: list ? { id: list.id, name: list.name, since: list.since } : null,
    listPrice: u.listPrice,
    charges: charges.map((c) => ({
      position: c.position,
      name: c.name,
      basis: c.basis,
      percent: c.percent,
      amountNgn: chargeAmount(c, u.listPrice ?? '0'),
      due: c.due,
    })),
    plans: plans.templates,
    defaultPlanId: plans.defaultId,
    discountLimitPercent: rules.discountLimitPercent,
    fxTolerancePercent: rules.fxTolerancePercent,
    offerDays: rules.offerDays,
    today,
    offerValidUntil: offerValidUntil(today, rules.offerDays),
    buyer,
    lastRates: await lastRates(ctx),
    sourceOfFundsAt: sofRule?.verifiedAt ? new Decimal(sofRule.value).toFixed(2) : null,
    heldFor: heldForOther
      ? {
          name: heldForOther.name,
          until: heldForOther.until.toISOString(),
          byName: heldForOther.byName,
        }
      : null,
    refusal,
  }
}

async function buyerOf(ctx: Ctx, contactId: string, today: string) {
  const b = await loadBuyer(ctx.db, ctx, contactId)
  const seesKyc = hasPermission(ctx.member.permissions, 'compliance', 'view')
  const [k] = seesKyc
    ? await ctx.db
        .select({
          status: buyerKyc.status,
          decidedAt: buyerKyc.decidedAt,
          idExpiresOn: buyerKyc.idExpiresOn,
        })
        .from(buyerKyc)
        .where(and(eq(buyerKyc.organizationId, ctx.organizationId), eq(buyerKyc.contactId, b.id)))
    : []
  return {
    id: b.id,
    name: b.name,
    country: b.country,
    defaultCurrency: currencyFor(b.country),
    kyc: k
      ? {
          status: k.status,
          decidedOn: k.decidedAt ? lagosTodayIso(k.decidedAt) : null,
          idExpired: k.status !== 'not_collected' && idExpired(k.idExpiresOn, today),
        }
      : null,
    emailMasked: maskEmail(b.email),
  }
}

type Unit = {
  number: string
  status: string
  archivedAt: Date | null
  projectName: string
  projectArchived: boolean
  entityName: string
  entityArchived: boolean
  listPrice: string | null
}

function refusalOf(
  u: Unit,
  block: Awaited<ReturnType<typeof projectBlock>>,
  heldForOther: boolean,
  ownHold: boolean,
): SubscriptionDraft['refusal'] {
  if (u.entityArchived || u.projectArchived) {
    return {
      reason: 'project_closed',
      message: u.entityArchived
        ? `${u.entityName} is archived, so nothing new is sold on its projects.`
        : `${u.projectName} is archived, so nothing new is sold on it.`,
    }
  }
  if (block.needsParcel) {
    return {
      reason: 'no_land_linked',
      message: `Link the land ${u.projectName} is built on before selling its units.`,
    }
  }
  if (block.block) {
    const what = block.block.reference
      ? `${ENCUMBRANCE_LABELS[block.block.encumbranceType]} ${block.block.reference}`
      : ENCUMBRANCE_LABELS[block.block.encumbranceType]
    return {
      reason: 'sales_blocked',
      message: block.block.parcelName
        ? `${what} blocks new sales on ${block.block.parcelName}.`
        : `${what} blocks new sales on this project's land.`,
    }
  }
  if (u.archivedAt || u.status === 'not_released' || !u.listPrice) {
    return { reason: 'no_price', message: `${u.number} has no price on the current list.` }
  }
  if (heldForOther)
    return { reason: 'unit_reserved', message: `${u.number} is held for another buyer.` }
  if (u.status !== 'available' && !(u.status === 'reserved' && ownHold)) {
    return { reason: 'unit_taken', message: `${u.number} is already sold or on offer.` }
  }
  return null
}
