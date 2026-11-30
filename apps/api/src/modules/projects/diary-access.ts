import { editableUntil, hasPermission } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { whoCanGrant } from '@/access/who-can-grant'
import type { DbOrTx } from '@/db/client'
import { diaryEntries, entities, projects, users } from '@/db/schema'
import { conflict, forbidden, notFound } from '@/lib/errors'
import { projectEntityJoin, projectScope } from './project-access'

// Who may see and change which diary entry (plan §6). An entry is in scope only through its
// project (projectScope, which honours company and project limits); outside it is NOT_FOUND.
// The author changes an entry for 24 hours after it reached Vento; after that, or for someone
// else's entry, archiving and hiding photos need Projects delete. Undoing someone else's archive
// or hide needs Projects delete too, even on the author's own entry.

type ScopeCtx = Pick<ServiceContext, 'organizationId' | 'member'>

/** Joins an entry to its project (same organization by the composite key). */
export const entryProjectJoin = and(
  eq(projects.organizationId, diaryEntries.organizationId),
  eq(projects.id, diaryEntries.projectId),
)

export type EntryRecord = {
  id: string
  projectId: string
  projectName: string
  entityId: string
  entityName: string
  entityArchived: boolean
  projectArchivedAt: Date | null
  authorUserId: string
  authorName: string
  entryOn: string
  savedOnDeviceAt: Date
  receivedAt: Date
  clientId: string
  queued: boolean
  version: number
  archivedAt: Date | null
  archivedByUserId: string | null
}

const entryColumns = {
  id: diaryEntries.id,
  projectId: diaryEntries.projectId,
  projectName: projects.name,
  entityId: projects.entityId,
  entityName: entities.name,
  entityArchived: sql<boolean>`${entities.status} = 'archived'`,
  projectArchivedAt: projects.archivedAt,
  authorUserId: diaryEntries.authorUserId,
  authorName: users.name,
  entryOn: diaryEntries.entryOn,
  savedOnDeviceAt: diaryEntries.savedOnDeviceAt,
  receivedAt: diaryEntries.receivedAt,
  clientId: diaryEntries.clientId,
  queued: diaryEntries.queued,
  version: diaryEntries.version,
  archivedAt: diaryEntries.archivedAt,
  archivedByUserId: diaryEntries.archivedByUserId,
}

/**
 * An entry in scope, or NOT_FOUND. `lock` takes its project FOR SHARE first (a project archive,
 * which locks it FOR UPDATE, waits or wins and is seen), then its company FOR SHARE, then the
 * entry FOR UPDATE: the same order as every Projects write, project first.
 */
export async function loadEntry(
  db: DbOrTx,
  ctx: ScopeCtx,
  id: string,
  options: { lock?: boolean } = {},
): Promise<EntryRecord> {
  const query = () =>
    db
      .select(entryColumns)
      .from(diaryEntries)
      .innerJoin(projects, entryProjectJoin)
      .innerJoin(entities, projectEntityJoin)
      .innerJoin(users, eq(users.id, diaryEntries.authorUserId))
      .where(and(projectScope(ctx), eq(diaryEntries.id, id)))
  const [found] = await query()
  if (!found) throw notFound()
  if (!options.lock) return found
  await lockProject(db, ctx, found.projectId)
  const [row] = await db
    .select({ id: diaryEntries.id })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.organizationId, ctx.organizationId), eq(diaryEntries.id, id)))
    .for('update')
  if (!row) throw notFound()
  // Read again under the locks, so an archive or edit that won is seen.
  const [fresh] = await query()
  if (!fresh) throw notFound()
  return fresh
}

/**
 * The project FOR SHARE, then its company FOR SHARE (writes under a project, plan §5). The
 * company is read under the project's lock, so a company move can't slip in between.
 */
export async function lockProject(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  projectId: string,
): Promise<void> {
  const [project] = await db
    .select({ entityId: projects.entityId })
    .from(projects)
    .where(and(eq(projects.organizationId, ctx.organizationId), eq(projects.id, projectId)))
    .for('share')
  if (!project) throw notFound()
  await db
    .select({ id: entities.id })
    .from(entities)
    .where(and(eq(entities.organizationId, ctx.organizationId), eq(entities.id, project.entityId)))
    .for('share')
}

/** The project's and company's archive state as committed now (after lockProject). */
export function entryReadOnly(
  e: Pick<EntryRecord, 'projectArchivedAt' | 'entityArchived' | 'entityName'>,
): void {
  if (e.projectArchivedAt) {
    throw conflict('project_archived', 'This project is archived. Restore it to change it.')
  }
  if (e.entityArchived) {
    throw conflict(
      'entity_archived',
      `${e.entityName} is archived. Restore the company to change this project.`,
    )
  }
}

export function assertEntryActive(e: Pick<EntryRecord, 'archivedAt'>): void {
  if (e.archivedAt) {
    throw conflict('entry_archived', 'This diary entry is archived. Restore it to change it.')
  }
}

/** The author, within 24 hours of the entry reaching Vento. */
export function isAuthorInWindow(
  ctx: Pick<ServiceContext, 'user'>,
  e: Pick<EntryRecord, 'authorUserId' | 'receivedAt'>,
  now: Date,
): boolean {
  return e.authorUserId === ctx.user.id && now.getTime() <= editableUntil(e.receivedAt).getTime()
}

/**
 * Archive, restore, hide or restore a photo: the author within 24 hours, or Projects delete.
 * `undoing` is who archived the entry or hid the photo being restored: when that's someone
 * else, only Projects delete may undo it (the author can't overturn a manager's hide).
 */
export function mayChangeEntry(
  ctx: Pick<ServiceContext, 'user' | 'member'>,
  e: Pick<EntryRecord, 'authorUserId' | 'receivedAt'>,
  now: Date,
  undoing: string | null = null,
): boolean {
  if (hasPermission(ctx.member.permissions, 'projects', 'delete')) return true
  if (undoing !== null && undoing !== ctx.user.id) return false
  return isAuthorInWindow(ctx, e, now)
}

/**
 * FORBIDDEN `not_author` unless mayChangeEntry, naming who can do it for anyone:
 * "Only owners, admins and project managers can archive other people's diary entries. Ask …".
 */
export async function assertMayChangeEntry(
  ctx: ServiceContext,
  e: Pick<EntryRecord, 'authorUserId' | 'receivedAt'>,
  now: Date,
  doing: string,
  undoing: string | null = null,
): Promise<void> {
  if (mayChangeEntry(ctx, e, now, undoing)) return
  const advice = await whoCanGrant(ctx.db, {
    organizationId: ctx.organizationId,
    module: 'projects',
    action: 'delete',
    doing,
    excludeUserId: ctx.user.id,
  })
  throw forbidden(
    'not_author',
    advice.message,
    advice.askName && advice.askRole
      ? { askName: advice.askName, askRole: advice.askRole }
      : undefined,
  )
}

/** "Diary · Victoria Gardens Phase 2 · 30 Nov": the audit target of every entry event. */
export function entryTarget(e: Pick<EntryRecord, 'id' | 'projectName' | 'entryOn'>) {
  return {
    type: 'diary_entry',
    id: e.id,
    label: `Diary · ${e.projectName} · ${shortDay(e.entryOn)}`,
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-11-30" → "30 Nov". */
export function shortDay(day: string): string {
  const [, m, d] = day.split('-')
  return `${Number(d)} ${MONTHS[Number(m) - 1] ?? m}`
}

/** The metadata every diary event carries (the audit log's filters and words). */
export function entryMetadata(
  e: Pick<EntryRecord, 'projectId' | 'projectName' | 'entityId' | 'clientId' | 'entryOn'>,
) {
  return {
    projectId: e.projectId,
    projectName: e.projectName,
    entityId: e.entityId,
    clientId: e.clientId,
    entryOn: e.entryOn,
  }
}
