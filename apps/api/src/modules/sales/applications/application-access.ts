import {
  APPLICATION_ERASE_AFTER_DAYS,
  type ApplicationStatus,
  applicationRef,
  applicationStatusAt,
} from '@vento/shared'
import { and, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import type { DbOrTx } from '@/db/client'
import { salesApplications } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import type { AuditActor } from '@/modules/audit/audit.service'

// Who reaches which application (plan §4, §6): it belongs to its project's company (entityScope)
// and reaches project limits through its project. Another organization's id, or one outside
// scope, is NOT_FOUND whatever it is.

type ScopeCtx = Pick<ServiceContext, 'organizationId' | 'member'>

export type ApplicationRecord = typeof salesApplications.$inferSelect

export const APPLICATION_TARGET = 'application'

/** The public form acts as this in the trail (plan §4): the applicant isn't a user. */
export const APPLICATION_FORM_ACTOR: AuditActor = { userId: null, name: 'Application form' }

/** Applications the member reaches: their company and project limits. */
export function applicationScope(ctx: ScopeCtx): SQL {
  const projects = ctx.member.projectIds
  return and(
    eq(salesApplications.organizationId, ctx.organizationId),
    entityScope(ctx.member, salesApplications.entityId),
    projects === null
      ? undefined
      : projects.length
        ? inArray(salesApplications.projectId, projects)
        : sql`false`,
  ) as SQL
}

/** The application in scope, optionally locked for update; NOT_FOUND otherwise. */
export async function loadApplication(
  db: DbOrTx,
  ctx: ScopeCtx,
  id: string,
  options: { lock?: boolean } = {},
): Promise<ApplicationRecord> {
  const query = db
    .select()
    .from(salesApplications)
    .where(and(applicationScope(ctx), eq(salesApplications.id, id)))
  const [row] = options.lock ? await query.for('update') : await query
  if (!row) throw notFound()
  return row
}

/** As the row reads now: a `sent` link past its expiry is `expired` before the sweep runs. */
export function liveStatus(
  row: Pick<ApplicationRecord, 'status' | 'expiresAt'>,
  now: Date = new Date(),
): ApplicationStatus {
  return applicationStatusAt(row.status, row.expiresAt, now)
}

/**
 * Send again works from a link nobody answered: live, expired, or withdrawn by staff. Never one
 * the system locked after 10 refused submits (someone was guessing at it), nor once erased or
 * already replaced (one successor per link: the newer one is the one to send again).
 */
export function canSendAgain(
  row: Pick<ApplicationRecord, 'withdrawnReason' | 'erasedAt'>,
  status: ApplicationStatus,
  replaced: boolean,
): boolean {
  if (replaced || row.erasedAt) return false
  if (status === 'withdrawn') return row.withdrawnReason !== 'locked'
  return status === 'sent' || status === 'expired'
}

/** "APP-0031 · Victoria Gardens Phase 2": never the prospect's name (it's erasable). */
export function applicationTarget(
  row: Pick<ApplicationRecord, 'id' | 'number'>,
  projectName: string,
): { type: string; id: string; label: string } {
  return {
    type: APPLICATION_TARGET,
    id: row.id,
    label: `${applicationRef(row.number)} · ${projectName}`,
  }
}

/** What every application event carries (plan §6). */
export function applicationMetadata(row: Pick<ApplicationRecord, 'projectId' | 'entityId'>) {
  return { projectId: row.projectId, entityId: row.entityId }
}

/**
 * Accept and Decline start here, with the row locked: it is waiting for review (submitted and not
 * erased) and still the version the review loaded. CONFLICT `not_submitted`, `stale`.
 */
export function assertWaiting(
  app: Pick<ApplicationRecord, 'status' | 'erasedAt' | 'version'>,
  expectedVersion: number,
): void {
  if (app.status !== 'submitted') {
    throw conflict('not_submitted', 'This application has already been decided. Refresh to see it.')
  }
  if (app.erasedAt) {
    throw conflict(
      'not_submitted',
      `Nobody reviewed this application within ${APPLICATION_ERASE_AFTER_DAYS} days, so its details were erased. Send them a new form.`,
    )
  }
  if (app.version !== expectedVersion) {
    throw conflict(
      'stale',
      'Someone changed this application a moment ago. Check it, then try again.',
    )
  }
}
