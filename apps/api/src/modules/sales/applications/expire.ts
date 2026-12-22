import { and, eq, lte, sql } from 'drizzle-orm'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { salesApplications } from '@/db/schema'
import { recordAudits } from '@/modules/audit/audit.service'
import {
  type ApplicationRecord,
  applicationMetadata,
  applicationTarget,
} from './application-access'

// A `sent` link past its expiry reads as expired at once (liveStatus); this stores it, as System,
// from the sales sweep or from Send again on a link the sweep hasn't reached.

export type ExpiringApplication = Pick<
  ApplicationRecord,
  'id' | 'organizationId' | 'number' | 'projectId' | 'entityId'
> & { projectName: string }

/** Moves these `sent` rows to `expired` (each still `sent`), auditing each. Rows locked by the caller. */
export async function expireApplications(
  tx: DbOrTx,
  rows: readonly ExpiringApplication[],
  now: Date,
): Promise<number> {
  const moved: ExpiringApplication[] = []
  for (const app of rows) {
    const done = await tx
      .update(salesApplications)
      .set({ status: 'expired', version: sql`${salesApplications.version} + 1`, updatedAt: now })
      .where(
        and(
          eq(salesApplications.organizationId, app.organizationId),
          eq(salesApplications.id, app.id),
          eq(salesApplications.status, 'sent'),
        ),
      )
      .returning({ id: salesApplications.id })
    if (done.length) moved.push(app)
  }
  await recordAudits(
    tx,
    moved.map((app) => ({
      organizationId: app.organizationId,
      action: 'sales.application.expired' as const,
      actor: SYSTEM_ACTOR,
      target: applicationTarget(app, app.projectName),
      metadata: applicationMetadata(app),
      at: now,
    })),
  )
  return moved.length
}

const BATCH = 200

/**
 * The `sales sweep` part (every 15 minutes): stores `expired` on every `sent` link past its expiry,
 * 200 per transaction, each locked (SKIP LOCKED: one being sent again expires there). Across
 * organizations, as System. Idempotent. Returns how many moved.
 */
export async function expireDueApplications(db: DbOrTx, now: Date): Promise<number> {
  let total = 0
  for (;;) {
    const moved = await db.transaction(async (tx) => {
      const due = await tx
        .select({
          id: salesApplications.id,
          organizationId: salesApplications.organizationId,
          number: salesApplications.number,
          projectId: salesApplications.projectId,
          entityId: salesApplications.entityId,
          projectName: sql<string>`(select p.name from projects p
            where p.organization_id = ${qualified(salesApplications.organizationId)}
              and p.id = ${qualified(salesApplications.projectId)})`,
        })
        .from(salesApplications)
        .where(and(eq(salesApplications.status, 'sent'), lte(salesApplications.expiresAt, now)))
        .orderBy(salesApplications.expiresAt)
        .limit(BATCH)
        .for('update', { of: salesApplications, skipLocked: true })
      return { rows: due.length, moved: await expireApplications(tx, due, now) }
    })
    total += moved.moved
    if (moved.rows < BATCH) break
  }
  return total
}
