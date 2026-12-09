import {
  hasPermission,
  LETTER_TERMS_PLACEHOLDER,
  type LetterTerms,
  type saveLetterTermsInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { projectLetterTerms, users } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { loadProject } from '@/modules/projects/project-access'
import { lockWritableProject } from './sales-access'

// A project's letter terms (slice 3 plan §2): plain text the lawyers keep, printed on every new
// letter of offer (issued letters keep their snapshot). No row = the placeholder, printed with a
// draft mark. Kept by Documents edit with Sales view and project access.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

const canEdit = (ctx: Pick<ServiceContext, 'member'>) =>
  hasPermission(ctx.member.permissions, 'documents', 'edit')

async function read(db: DbOrTx, ctx: Ctx, projectId: string): Promise<LetterTerms> {
  const [row] = await db
    .select({ body: projectLetterTerms.body, version: projectLetterTerms.version, by: users.name })
    .from(projectLetterTerms)
    .innerJoin(users, eq(users.id, projectLetterTerms.updatedByUserId))
    .where(
      and(
        eq(projectLetterTerms.organizationId, ctx.organizationId),
        eq(projectLetterTerms.projectId, projectId),
      ),
    )
  return {
    projectId,
    body: row?.body ?? LETTER_TERMS_PLACEHOLDER,
    isPlaceholder: !row,
    version: row?.version ?? 0,
    updatedByName: row?.by ?? null,
    can: { edit: canEdit(ctx) },
  }
}

export async function getLetterTerms(ctx: Ctx, projectId: string): Promise<LetterTerms> {
  const p = await loadProject(ctx.db, ctx, projectId)
  return read(ctx.db, ctx, p.id)
}

export async function saveLetterTerms(
  ctx: ServiceContext,
  input: z.output<typeof saveLetterTermsInput>,
): Promise<LetterTerms> {
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritableProject(tx, ctx, input.projectId)
    const current = await read(tx, ctx, p.id)
    if (current.version !== input.expectedVersion) {
      throw conflict(
        'stale',
        `${current.updatedByName ?? 'Someone'} changed these terms a moment ago. Check the latest, then save again.`,
        { changedByName: current.updatedByName ?? undefined },
      )
    }
    if (!current.isPlaceholder && current.body === input.body) return current
    if (current.isPlaceholder) {
      const inserted = await tx
        .insert(projectLetterTerms)
        .values({
          organizationId: ctx.organizationId,
          projectId: p.id,
          body: input.body,
          updatedByUserId: ctx.user.id,
        })
        .onConflictDoNothing()
        .returning({ id: projectLetterTerms.id })
      if (inserted.length === 0) {
        throw conflict(
          'stale',
          'Someone saved these terms a moment ago. Check the latest, then save again.',
        )
      }
    } else {
      await tx
        .update(projectLetterTerms)
        .set({
          body: input.body,
          version: sql`${projectLetterTerms.version} + 1`,
          updatedByUserId: ctx.user.id,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(projectLetterTerms.organizationId, ctx.organizationId),
            eq(projectLetterTerms.projectId, p.id),
          ),
        )
    }
    // Lengths only, never the text (plan §6).
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.letter_terms.updated',
      actor: actorOf(ctx),
      target: { type: 'project', id: p.id, label: p.name },
      before: { length: current.isPlaceholder ? 0 : current.body.length },
      after: { length: input.body.length },
      metadata: { projectId: p.id, entityId: p.entityId },
    })
    return read(tx, ctx, p.id)
  })
}
