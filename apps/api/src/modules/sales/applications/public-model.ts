import {
  type ApplicationSofRule,
  applicationRef,
  applicationSofRequired,
  COUNTRIES,
  countryName,
  Decimal,
  type FormSnapshot,
  formSnapshot,
  lagosTodayIso,
} from '@vento/shared'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  entities,
  projects,
  salesApplicationDetails,
  salesApplications,
  units,
  unitTypes,
} from '@/db/schema'
import { logoSize } from '@/documents/pdf/brand'
import { brandFor, type ResolvedBrand } from '@/modules/branding/brand-for'
import { offeredPlansReadOnly } from '@/modules/payments/seam'
import { organizationAvailability } from '@/platform/availability'
import type { FeatureStore } from '@/platform/feature-store'
import { loadOrganizationPlan } from '@/platform/snapshot'
import { findRuleOn } from '@/platform/statutory'
import { hashToken } from '../price-sheet-links'
import { unitCurrentListSql, unitPriceOnSql } from '../price-sql'
import { unitSellableSql } from './application-interest'
import { optionsFor, snapshotOf } from './form-options.service'

// What the public form reads (plan §4 `public-model.ts`, decision 0046): one indexed read by the
// token's hash joined to the project and its company, then the live checks: still `sent`, not
// expired, the project and company live, and `sales.applications` available to the organization.
// The form's facts: the brand, the options snapshot (taken on the first open, kept after), what's
// sellable on the project (units and types, never a price), the plans offered, and which choices
// need source of funds. Nothing here is personal except the prefill, which only /prefill returns.

export type LinkRow = {
  id: string
  organizationId: string
  entityId: string
  projectId: string
  number: number
  status: string
  expiresAt: Date
  formSnapshot: unknown
  sentByUserId: string
  prefillName: string | null
  prefillPhone: string | null
  prefillUnitId: string | null
  prefillUnitTypeId: string | null
  prefillPlanTemplateId: string | null
  projectName: string
  company: string
  rcNumber: string | null
  live: boolean
}

export type LinkLookup =
  /** No link has this token: the neutral page, naming nobody. */
  | { state: 'unknown' }
  /** Used, expired, withdrawn, archived or the feature off: the page names the company. */
  | { state: 'dead'; link: LinkRow }
  | { state: 'live'; link: LinkRow; landOn: boolean }

async function readLink(db: DbOrTx, token: string, now: Date): Promise<LinkRow | null> {
  const a = salesApplications
  const [row] = await db
    .select({
      id: a.id,
      organizationId: a.organizationId,
      entityId: a.entityId,
      projectId: a.projectId,
      number: a.number,
      status: a.status,
      expiresAt: a.expiresAt,
      formSnapshot: a.formSnapshot,
      sentByUserId: a.sentByUserId,
      prefillName: a.prefillName,
      prefillPhone: a.prefillPhone,
      prefillUnitId: a.prefillUnitId,
      prefillUnitTypeId: a.prefillUnitTypeId,
      prefillPlanTemplateId: a.prefillPlanTemplateId,
      projectName: projects.name,
      company: entities.name,
      rcNumber: entities.rcNumber,
      live: sql<boolean>`${a.status} = 'sent' and ${a.expiresAt} > ${now.toISOString()}::timestamptz
        and ${projects.archivedAt} is null and ${entities.status} <> 'archived'`,
    })
    .from(a)
    .innerJoin(
      projects,
      and(eq(projects.organizationId, a.organizationId), eq(projects.id, a.projectId)),
    )
    .innerJoin(
      entities,
      and(eq(entities.organizationId, a.organizationId), eq(entities.id, a.entityId)),
    )
    // On sales_applications_token_hash_unique: one probe.
    .where(eq(a.tokenHash, hashToken(token)))
  return row ?? null
}

/** The link behind a token and whether it can still be answered (each request, never cached). */
export async function lookupApplicationLink(
  db: DbOrTx,
  features: FeatureStore,
  token: string,
  now: Date,
): Promise<LinkLookup> {
  const link = await readLink(db, token, now)
  if (!link) return { state: 'unknown' }
  if (!link.live) return { state: 'dead', link }
  const plan = await loadOrganizationPlan(db, link.organizationId)
  const available = organizationAvailability(
    await features.get(),
    { organizationId: link.organizationId, ...plan },
    now,
  )
  // The feature switched off reads exactly like a used link (plan §5).
  if (!available.has('sales.applications')) return { state: 'dead', link }
  return { state: 'live', link, landOn: available.has('land') }
}

/**
 * What the link is answered under: its snapshot, or the company's options now. `take` stores it
 * (the first GET); a POST with no GET before it reads it here and stores it with the submission,
 * so a refused submit writes nothing but its count. Never stored twice (the guard freezes it).
 */
export async function snapshotFor(
  db: DbOrTx,
  link: LinkRow,
  options: { take: boolean },
): Promise<FormSnapshot> {
  const kept = formSnapshot.safeParse(link.formSnapshot)
  if (kept.success) return kept.data
  const taken = snapshotOf(await optionsFor(db, link.organizationId, link.entityId))
  if (!options.take) return taken
  const [row] = await db
    .update(salesApplications)
    .set({ formSnapshot: taken, openedAt: sql`now()` })
    .where(
      and(
        eq(salesApplications.organizationId, link.organizationId),
        eq(salesApplications.id, link.id),
        isNull(salesApplications.formSnapshot),
      ),
    )
    .returning({ formSnapshot: salesApplications.formSnapshot })
  if (row) return taken
  // Another request opened it a moment ago: read what it took.
  const [again] = await db
    .select({ formSnapshot: salesApplications.formSnapshot })
    .from(salesApplications)
    .where(
      and(
        eq(salesApplications.organizationId, link.organizationId),
        eq(salesApplications.id, link.id),
      ),
    )
  return formSnapshot.parse(again?.formSnapshot)
}

/** A choice on the interest step: `unit:<id>` or `type:<id>`, with its list price for the rule. */
export type InterestOption = { value: string; label: string; priceNgn: string }

export type InterestOptions = {
  types: InterestOption[]
  units: InterestOption[]
  plans: { value: string; label: string }[]
}

/**
 * Units drawn on the page at most (types always cover the rest): keeps the page small. Only the
 * drawing is capped: checks and the prefilled choice use every sellable unit (listedUnits).
 */
export const MAX_LISTED_UNITS = 300

/** The units to draw: the first MAX_LISTED_UNITS, plus the chosen one wherever it sorts. */
export function listedUnits(units: readonly InterestOption[], chosen: string): InterestOption[] {
  const shown = units.slice(0, MAX_LISTED_UNITS)
  if (!chosen.startsWith('unit:') || shown.some((u) => u.value === chosen)) return shown
  const pick = units.find((u) => u.value === chosen)
  return pick ? [...shown, pick] : shown
}

/**
 * What can be chosen now: the project's sellable units and types (the price sheet's rule) and the
 * plans it offers. Prices stay server-side; a type counts at its highest sellable price (plan §2).
 */
export async function interestOptions(
  db: DbOrTx,
  link: Pick<LinkRow, 'organizationId' | 'projectId'>,
  at: { today: string; landOn: boolean },
): Promise<InterestOptions> {
  const price = unitPriceOnSql(unitCurrentListSql(at.today))
  const [rows, plans] = await Promise.all([
    db
      .select({
        id: units.id,
        number: units.number,
        typeId: unitTypes.id,
        typeName: unitTypes.name,
        price: sql<string>`${price}`,
      })
      .from(units)
      .innerJoin(
        unitTypes,
        and(eq(unitTypes.organizationId, units.organizationId), eq(unitTypes.id, units.unitTypeId)),
      )
      .where(
        and(
          eq(units.organizationId, link.organizationId),
          eq(units.projectId, link.projectId),
          unitSellableSql(at.today, at.landOn),
        ),
      )
      .orderBy(asc(sql`lower(${unitTypes.name})`), asc(units.number)),
    offeredPlansReadOnly(db, link.organizationId, link.projectId),
  ])
  const types = new Map<string, InterestOption>()
  for (const r of rows) {
    const t = types.get(r.typeId)
    if (!t || new Decimal(r.price).gt(t.priceNgn)) {
      types.set(r.typeId, { value: `type:${r.typeId}`, label: r.typeName, priceNgn: r.price })
    }
  }
  return {
    types: [...types.values()],
    units: rows.map((r) => ({
      value: `unit:${r.id}`,
      label: `${r.number} · ${r.typeName}`,
      priceNgn: r.price,
    })),
    plans: plans.map((p) => ({ value: p.id, label: p.name })),
  }
}

/** The option for this choice when it can still be chosen, else null. */
export function findInterest(options: InterestOptions, value: string): InterestOption | null {
  return [...options.types, ...options.units].find((o) => o.value === value) ?? null
}

export type FormFacts = {
  snapshot: FormSnapshot
  brand: ResolvedBrand
  logo: { width: number; height: number } | null
  interest: InterestOptions
  rule: ApplicationSofRule
  today: string
  /** What the link named and can still be chosen. */
  chosen: { interest: string; plan: string } | null
}

/** The link's prefilled interest as the select's values, when still on offer. */
function chosenOf(link: LinkRow, options: InterestOptions): FormFacts['chosen'] {
  const named = link.prefillUnitId
    ? `unit:${link.prefillUnitId}`
    : link.prefillUnitTypeId
      ? `type:${link.prefillUnitTypeId}`
      : ''
  const interest = named && findInterest(options, named) ? named : ''
  const plan = options.plans.some((p) => p.value === link.prefillPlanTemplateId)
    ? (link.prefillPlanTemplateId ?? '')
    : ''
  return interest || plan ? { interest, plan } : null
}

/** Everything the form page (and the submit's checks) needs about a live link. */
export async function formFacts(
  db: DbOrTx,
  link: LinkRow,
  landOn: boolean,
  now: Date,
  options: { take: boolean },
): Promise<FormFacts> {
  const today = lagosTodayIso(now)
  const [snapshot, brand, interest, rule] = await Promise.all([
    snapshotFor(db, link, options),
    brandFor(db, link.organizationId, link.entityId),
    interestOptions(db, link, { today, landOn }),
    findRuleOn(db, 'aml.source_of_funds_threshold', today),
  ])
  const logo = await logoSize(db, link.organizationId, brand.logoFileId)
  return { snapshot, brand, logo, interest, rule, today, chosen: chosenOf(link, interest) }
}

/** Whether source of funds is needed for this choice (blank: nothing chosen, always asked). */
export function sofRequiredFor(
  facts: Pick<FormFacts, 'rule' | 'interest'>,
  value: string,
): boolean {
  const option = value ? findInterest(facts.interest, value) : null
  return applicationSofRequired(facts.rule, option?.priceNgn ?? null)
}

type CountryOption = { code: string; name: string; dial: string }
let countries: CountryOption[] | null = null

/** Countries for the selects: Nigeria first, then by name (worked out once per process). */
export function countryOptions(): CountryOption[] {
  if (countries) return countries
  const all = COUNTRIES.map((c) => ({ code: c.code, name: countryName(c.code), dial: c.dial }))
  const rest = all.filter((c) => c.code !== 'NG').sort((a, b) => a.name.localeCompare(b.name))
  const ng = all.find((c) => c.code === 'NG')
  countries = ng ? [ng, ...rest] : rest
  return countries
}

/**
 * The thank-you a browser without the script is sent to after its POST (303, so a refresh never
 * posts again): only for this link, only in the hour after it was submitted, first name and
 * reference only. Null otherwise (then the used-link page).
 */
export async function recentThanks(
  db: DbOrTx,
  link: Pick<LinkRow, 'id' | 'organizationId' | 'number'>,
): Promise<{ name: string; reference: string } | null> {
  const [row] = await db
    .select({ name: salesApplicationDetails.name })
    .from(salesApplications)
    .innerJoin(
      salesApplicationDetails,
      and(
        eq(salesApplicationDetails.organizationId, salesApplications.organizationId),
        eq(salesApplicationDetails.applicationId, salesApplications.id),
      ),
    )
    .where(
      and(
        eq(salesApplications.organizationId, link.organizationId),
        eq(salesApplications.id, link.id),
        eq(salesApplications.status, 'submitted'),
        sql`${salesApplications.submittedAt} > now() - interval '1 hour'`,
      ),
    )
  return row ? { name: row.name, reference: applicationRef(link.number) } : null
}
