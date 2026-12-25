import {
  type AskPage,
  type Currency,
  hasPermission,
  parseSubscriptionRef,
  subscriptionRef,
} from '@vento/shared'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { projects, subscriptions, units } from '@/db/schema'
import { projectScope } from '@/modules/projects/project-access'
import { subscriptionScope } from '@/modules/sales/subscription-access'
import { readOnly } from '../read-only'
import type { AskRecordPage, ToolContext } from './parts'
import { canOpenLand, canOpenProjects, parcelById, projectById } from './records-places'
import { findProject } from './scope'

// Finding one record for record_lookup (plan ask-brick-2 §2 *Finding the record*), with the
// page's own scope: `subscriptionScope` for a sale, the unit's project in `projectScope` for a
// unit. A record outside the person's limits, in another organization or not there at all gets
// the same not-found sentence, which only ever echoes a reference parsed into its canonical form
// (never text the person typed). Archived units are found: their page opens them read-only.
// Parcels and projects are found in records-places.ts; the page pointer re-read covers all four.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

export type FoundSale = {
  id: string
  reference: string
  entityId: string
  projectId: string
  currency: Currency
}
export type FoundUnit = {
  id: string
  number: string
  projectId: string
  projectName: string
  entityId: string
}
export type Found<T> =
  | { found: T; problem: null }
  | { found: null; problem: Record<string, unknown> }

const problem = (p: Record<string, unknown>) => ({ found: null, problem: p }) as const

const SALE_UNCLEAR = { unclear: 'Which sale? Give its reference, like SUB-0044.' }
const UNIT_UNCLEAR = { unclear: 'Which unit? Give its number, like B-12.' }

const CHECK = ' Check the number and ask again.'

export const saleNotFound = (ref: string | null) => ({
  not_found: `I can't find ${ref ?? 'that sale'} among the sales you can open.${CHECK}`,
})
export const unitNotFound = (number: string | null) => ({
  not_found: `I can't find ${number ? `unit ${number}` : 'that unit'} among the units you can open.${CHECK}`,
})

/** Sales view on a switched-on Sales: every record part and page pointer needs both. */
export function canOpenSales(ctx: Pick<ServiceContext, 'member' | 'features'>): boolean {
  return ctx.features.has('sales') && hasPermission(ctx.member.permissions, 'sales', 'view')
}

async function saleById(ctx: Ctx, where: SQL): Promise<FoundSale | null> {
  const [row] = await ctx.db
    .select({
      id: subscriptions.id,
      number: subscriptions.number,
      entityId: subscriptions.entityId,
      projectId: subscriptions.projectId,
      currency: subscriptions.currency,
    })
    .from(subscriptions)
    .where(and(subscriptionScope(ctx), where))
  return row
    ? {
        id: row.id,
        reference: subscriptionRef(row.number),
        entityId: row.entityId,
        projectId: row.projectId,
        currency: row.currency as Currency,
      }
    : null
}

/** Units matching `where` inside the person's projects, with their project. */
function unitsWhere(ctx: Ctx, where: SQL) {
  return ctx.db
    .select({
      id: units.id,
      number: units.number,
      projectId: projects.id,
      projectName: projects.name,
      entityId: projects.entityId,
    })
    .from(units)
    .innerJoin(
      projects,
      and(eq(projects.organizationId, units.organizationId), eq(projects.id, units.projectId)),
    )
    .where(and(projectScope(ctx), where))
    .orderBy(projects.name)
}

/**
 * The page pointer, re-read in the person's limits: only a sale, unit, parcel or project they
 * can open, each behind its own module and view. Read in a read-only transaction, as the tools'
 * reads are.
 */
export async function pageRecordOf(ctx: Ctx, page: AskPage | undefined) {
  const id = page?.recordId
  if (!page || !id || !mayOpen(ctx, page.key)) return null
  return readOnly(ctx.db, (db) => pageRecordIn({ ...ctx, db }, page.key, id))
}

/** The module and view each record page needs (the page's own gate). */
function mayOpen(ctx: Ctx, key: AskPage['key']): boolean {
  if (key === 'subscription' || key === 'unit') return canOpenSales(ctx)
  if (key === 'parcel') return canOpenLand(ctx)
  if (key === 'project') return canOpenProjects(ctx)
  return false
}

async function pageRecordIn(ctx: Ctx, key: AskPage['key'], id: string) {
  if (key === 'subscription') {
    const sale = await saleById(ctx, eq(subscriptions.id, id))
    return sale ? { key: 'subscription' as const, recordId: sale.id, sale } : null
  }
  if (key === 'unit') {
    const [unit] = await unitsWhere(ctx, eq(units.id, id))
    return unit ? { key: 'unit' as const, recordId: unit.id, unit } : null
  }
  if (key === 'parcel') {
    const parcel = await parcelById(ctx, id)
    return parcel ? { key: 'parcel' as const, recordId: parcel.id, parcel } : null
  }
  if (key === 'project') {
    const project = await projectById(ctx, id)
    return project ? { key: 'project' as const, recordId: project.id, project } : null
  }
  return null
}

/** Just the pointer, for the tool context. */
export async function recordPageOf(ctx: Ctx, page: AskPage): Promise<AskRecordPage | null> {
  const found = await pageRecordOf(ctx, page)
  return found && { key: found.key, recordId: found.recordId }
}

/** A sale by reference ("SUB-0044", "sub 44", "44"), or the sale the panel is open on for "". */
export async function findSale(ctx: ToolContext, reference: string): Promise<Found<FoundSale>> {
  const term = reference.trim()
  if (!term) {
    if (ctx.page?.key !== 'subscription') return problem(SALE_UNCLEAR)
    const sale = await saleById(ctx, eq(subscriptions.id, ctx.page.recordId))
    return sale ? { found: sale, problem: null } : problem(SALE_UNCLEAR)
  }
  const n = parseSubscriptionRef(term)
  if (n === null) return problem(saleNotFound(null))
  const sale = await saleById(ctx, eq(subscriptions.number, n))
  return sale ? { found: sale, problem: null } : problem(saleNotFound(subscriptionRef(n)))
}

/** "B-12", "b12", "A-14A": what a unit number looks like, so it may be echoed back. */
const UNIT_NUMBER = /^[A-Za-z]{0,3}-?\d{1,5}[A-Za-z]?$/

/** "unit B-12" → "B-12". */
function unitTerm(reference: string): string {
  return reference
    .trim()
    .replace(/^unit\s+/i, '')
    .trim()
}

/** "an A-02", "a B-12": "an" before a letter said with a vowel sound (A, E, F, H, I, L, M, …). */
export function withArticle(number: string): string {
  return /^[AEFHILMNORSX]/i.test(number) ? `an ${number}` : `a ${number}`
}

/** "in Parkview Residences and in Lekki Pearl" (and "A, B and in C" for more). */
function inEach(names: readonly string[]): string {
  const ins = names.map((n) => `in ${n}`)
  return ins.length <= 1 ? (ins[0] ?? '') : `${ins.slice(0, -1).join(', ')} and ${ins.at(-1)}`
}

/**
 * A unit by number, narrowed by its project's name when given; "" is the unit the panel is open
 * on. The same number in several projects the person can open is ambiguous: no figures.
 */
export async function findUnit(
  ctx: ToolContext,
  reference: string,
  projectName: string,
): Promise<Found<FoundUnit>> {
  const term = unitTerm(reference)
  if (!term) {
    if (ctx.page?.key !== 'unit') return problem(UNIT_UNCLEAR)
    const [unit] = await unitsWhere(ctx, eq(units.id, ctx.page.recordId))
    return unit ? { found: unit, problem: null } : problem(UNIT_UNCLEAR)
  }
  const shown = UNIT_NUMBER.test(term) ? term.toUpperCase() : null
  const project = await findProject(ctx, projectName)
  if (project.problem) return problem(project.problem)
  const rows = await unitsWhere(ctx, eq(sql`lower(${units.number})`, term.toLowerCase()))
  const matches = project.found ? rows.filter((r) => r.projectId === project.found?.id) : rows
  const [first] = matches
  if (!first) return problem(unitNotFound(shown))
  if (matches.length === 1) return { found: first, problem: null }
  // Asked on a unit's page about that unit's own number: it means this one.
  const here = matches.find((m) => ctx.page?.key === 'unit' && m.id === ctx.page.recordId)
  if (here) return { found: here, problem: null }
  const names = [...new Set(matches.map((m) => m.projectName))]
  return problem({
    ambiguous: `There's ${shown ? withArticle(shown) : 'a unit by that number'} ${inEach(names)}. Which one?`,
    matches: names,
  })
}
