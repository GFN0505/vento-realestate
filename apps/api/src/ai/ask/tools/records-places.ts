import {
  hasPermission,
  type PermissionSet,
  parcelReference,
  parseParcelReference,
} from '@vento/shared'
import { and, eq, type SQL, type SQLWrapper, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { entities, parcels, projects } from '@/db/schema'
import { parcelScope } from '@/modules/land/land-access'
import { projectScope } from '@/modules/projects/project-access'
import type { ToolContext } from './parts'

// Finding a parcel or a project for record_lookup (plan ask-brick-2 §2, PR 2), with the page's
// own scope: `parcelScope` (company limits) for a parcel, `projectScope` for a project. As for
// sales, outside the limits, another organization and not there read the same. A parcel is only
// ever named by its reference ("P-0007"): its name can carry a landowner's, so a name the person
// typed finds it but is never echoed back.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

export type FoundParcel = { id: string; reference: string; entityId: string; company: string }
export type FoundProject = { id: string; name: string; entityId: string }
type Found<T> = { found: T; problem: null } | { found: null; problem: Record<string, unknown> }

const problem = (p: Record<string, unknown>) => ({ found: null, problem: p }) as const

const PARCEL_UNCLEAR = { unclear: 'Which parcel? Give its reference, like P-0007.' }
const PROJECT_UNCLEAR = { unclear: 'Which project? Give its name.' }

export const parcelNotFound = (reference: string | null) => ({
  not_found: reference
    ? `I can't find ${reference} among the parcels you can open. Check the number and ask again.`
    : "I can't find that parcel among the parcels you can open. Check the name and ask again.",
})
const PROJECT_NOT_FOUND = {
  not_found:
    "I can't find that project among the projects you can open. Check the name and ask again.",
}

/** The views the parcel and project parts need (the parts check the module themselves). */
export const canViewLand = (p: PermissionSet) => hasPermission(p, 'land', 'view')
export const canViewProjects = (p: PermissionSet) => hasPermission(p, 'projects', 'view')

/** Land view on a switched-on Land: the parcel page pointer needs both. */
export function canOpenLand(ctx: Pick<ServiceContext, 'member' | 'features'>): boolean {
  return ctx.features.has('land') && canViewLand(ctx.member.permissions)
}

/** Projects view on a switched-on Projects. */
export function canOpenProjects(ctx: Pick<ServiceContext, 'member' | 'features'>): boolean {
  return ctx.features.has('projects') && canViewProjects(ctx.member.permissions)
}

/** At most this many matches by name are named back; past it, "and more". */
const MAX_MATCHES = 6

/** Case-insensitive on both sides, in SQL. */
const nameIs = (column: SQLWrapper, term: string) => sql`lower(${column}) = lower(${term})`
const nameHas = (column: SQLWrapper, term: string) =>
  sql`lower(${column}) like lower(${`%${likeEscaped(term)}%`})`

/** Parcels matching `where` in the person's companies, oldest reference first (archived too). */
async function parcelsWhere(ctx: Ctx, where: SQL): Promise<FoundParcel[]> {
  const rows = await ctx.db
    .select({
      id: parcels.id,
      n: parcels.referenceNumber,
      entityId: parcels.entityId,
      company: entities.name,
    })
    .from(parcels)
    .innerJoin(
      entities,
      and(eq(entities.organizationId, parcels.organizationId), eq(entities.id, parcels.entityId)),
    )
    .where(and(parcelScope(ctx), where))
    .orderBy(parcels.referenceNumber)
    // One past the most named back, so "and more" knows there are more.
    .limit(MAX_MATCHES + 1)
  return rows.map((r) => ({
    id: r.id,
    reference: parcelReference(r.n),
    entityId: r.entityId,
    company: r.company,
  }))
}

export async function parcelById(ctx: Ctx, id: string): Promise<FoundParcel | null> {
  const [p] = await parcelsWhere(ctx, eq(parcels.id, id))
  return p ?? null
}

/** A project by id in the person's limits (archived too: its page opens it read-only). */
export async function projectById(ctx: Ctx, id: string): Promise<FoundProject | null> {
  const [p] = await ctx.db
    .select({ id: projects.id, name: projects.name, entityId: projects.entityId })
    .from(projects)
    .where(and(projectScope(ctx), eq(projects.id, id)))
  return p ?? null
}

/** "P-0003, P-0007 and P-0011" (or "P-0001, …, P-0006 and more"): by reference only. */
function referencesOf(found: readonly FoundParcel[]): string {
  const refs = found.slice(0, MAX_MATCHES).map((p) => p.reference)
  if (found.length > MAX_MATCHES) return `${refs.join(', ')} and more`
  return refs.length <= 1 ? (refs[0] ?? '') : `${refs.slice(0, -1).join(', ')} and ${refs.at(-1)}`
}

/**
 * A parcel by reference ("P-0007", "p7", "7"), or by name (exact, else the only partial match);
 * "" is the parcel the panel is open on. Several parcels by that name → ambiguous, by reference.
 */
export async function findParcel(ctx: ToolContext, reference: string): Promise<Found<FoundParcel>> {
  const term = reference.trim()
  if (!term) {
    if (ctx.page?.key !== 'parcel') return problem(PARCEL_UNCLEAR)
    const here = await parcelById(ctx, ctx.page.recordId)
    return here ? { found: here, problem: null } : problem(PARCEL_UNCLEAR)
  }
  const n = parseParcelReference(term)
  if (n !== null) {
    const [p] = await parcelsWhere(ctx, eq(parcels.referenceNumber, n))
    return p ? { found: p, problem: null } : problem(parcelNotFound(parcelReference(n)))
  }
  const exact = await parcelsWhere(ctx, nameIs(parcels.name, term))
  const rows = exact.length ? exact : await parcelsWhere(ctx, nameHas(parcels.name, term))
  const [first] = rows
  if (!first) return problem(parcelNotFound(null))
  if (rows.length === 1) return { found: first, problem: null }
  return problem({
    ambiguous: `More than one parcel has that name: ${referencesOf(rows)}. Which one?`,
    matches: rows.slice(0, MAX_MATCHES).map((p) => p.reference),
  })
}

/** `%` and `_` typed by the person match themselves. */
function likeEscaped(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** Projects matching `where` in the person's limits, archived too (their page opens them). */
function projectsWhere(ctx: Ctx, where: SQL) {
  return ctx.db
    .select({ id: projects.id, name: projects.name, entityId: projects.entityId })
    .from(projects)
    .where(and(projectScope(ctx), where))
    .orderBy(projects.name)
    .limit(MAX_MATCHES + 1)
}

/**
 * A project by name: the exact name (any case), else the only partial match, in `projectScope`,
 * archived projects included (the shell's picker leaves them out, but their page and its first
 * example name them). "" is the project the panel is open on.
 */
export async function findProjectRecord(
  ctx: ToolContext,
  reference: string,
): Promise<Found<FoundProject>> {
  const term = reference.trim()
  if (!term) {
    if (ctx.page?.key !== 'project') return problem(PROJECT_UNCLEAR)
    const here = await projectById(ctx, ctx.page.recordId)
    return here ? { found: here, problem: null } : problem(PROJECT_UNCLEAR)
  }
  const exact = await projectsWhere(ctx, nameIs(projects.name, term))
  const rows = exact.length ? exact : await projectsWhere(ctx, nameHas(projects.name, term))
  const [first] = rows
  if (!first) return problem(PROJECT_NOT_FOUND)
  if (rows.length === 1) return { found: first, problem: null }
  // As the figures tools ask (scope.ts): the matches go in `matches`, the model names them.
  return problem({
    ambiguous: 'Which project?',
    matches: rows.slice(0, MAX_MATCHES).map((p) => p.name),
  })
}
