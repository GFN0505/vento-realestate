import type { ApplicationDetail, declineApplicationInput } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { salesApplications } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { loadProject } from '@/modules/projects/project-access'
import { applicationMetadata, applicationTarget, loadApplication } from './application-access'
import { eraseApplication } from './erase'
import { applicationDetailOf } from './review-read'

// Decline (plan §4, sales.edit): a reason code and an optional note (required for Other). The
// applicant isn't told; a new link can be sent. *Asked us to stop* erases at once (owner,
// question 5): the details and files go, the prefill and note are cleared, and what happened
// (status, dates, reason, who decided) stays.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features' | 'user'>

export async function declineApplication(
  ctx: Ctx,
  input: z.output<typeof declineApplicationInput>,
  now: Date = new Date(),
): Promise<ApplicationDetail> {
  return ctx.db.transaction(async (tx) => {
    const peek = await loadApplication(tx, ctx, input.id)
    // Project first (the lock order). Declining is fine on a read-only project: nothing is sold.
    const project = await loadProject(tx, ctx, peek.projectId, { lock: true })
    const app = await loadApplication(tx, ctx, input.id, { lock: true })
    if (app.status !== 'submitted') {
      throw conflict(
        'not_submitted',
        'This application has already been decided. Refresh to see it.',
      )
    }
    if (app.version !== input.expectedVersion) {
      throw conflict(
        'stale',
        'Someone changed this application a moment ago. Check it, then try again.',
      )
    }
    const erase = input.reason === 'asked_to_stop'
    await tx
      .update(salesApplications)
      .set({
        status: 'declined',
        decidedAt: now,
        decidedByUserId: ctx.user.id,
        declineReason: input.reason,
        declineNote: erase ? null : (input.note ?? null),
        version: sql`${salesApplications.version} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(salesApplications.organizationId, ctx.organizationId),
          eq(salesApplications.id, app.id),
        ),
      )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.application.declined',
      actor: actorOf(ctx),
      target: applicationTarget(app, project.name),
      // The reason code only: the note may hold personal data.
      metadata: { ...applicationMetadata(app), reason: input.reason, hasNote: Boolean(input.note) },
      at: now,
    })
    if (erase) {
      const declined = await loadApplication(tx, ctx, app.id, { lock: true })
      await eraseApplication(tx, declined, project.name, actorOf(ctx), now)
    }
    return applicationDetailOf(tx, ctx, app.id, now)
  })
}
