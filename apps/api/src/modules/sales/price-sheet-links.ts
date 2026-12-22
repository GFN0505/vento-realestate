import { createHash, randomBytes } from 'node:crypto'
import type { PriceSheetLink } from '@vento/shared'
import { and, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { priceSheetLinks, projects, users } from '@/db/schema'
import type { LinkOffReason } from '@/db/schema/price-sheet'
import { env } from '@/env'
import { conflict, isGuardViolation, isUniqueViolation, notFound } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit, recordAudits } from '@/modules/audit/audit.service'
import { loadProject, projectTarget } from '@/modules/projects/project-access'
import { openValue, sealValue } from '@/pii/sealed-values'
import { loadPriceSheet, staffReader } from './price-sheet-model'
import { lockWritableProject, salesMetadata } from './sales-access'

// Price sheet share links (decision 0044): one live link per project, opened by a 128-bit token.
// The table keeps the token's SHA-256 (the public lookup) and a sealed copy (so staff can copy the
// address again); the token itself is never logged or audited. A link is turned off, never
// deleted; a person's turn-off can be undone for 15 minutes while no newer link exists (0055).

const TOKEN_BYTES = 16
const UNDO_MS = 15 * 60_000
const SEALED_FIELD = 'price_sheet_link'

/** base64url of 16 random bytes: 22 characters. */
export const TOKEN_SHAPE = /^[A-Za-z0-9_-]{22}$/

export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest()
}

export function linkUrl(token: string): string {
  return `${env.WEB_ORIGIN.replace(/\/$/, '')}/p/${token}`
}

type LinkRow = typeof priceSheetLinks.$inferSelect

async function urlOf(db: DbOrTx, row: LinkRow): Promise<string | null> {
  try {
    const token = await openValue(
      db,
      { organizationId: row.organizationId, rowId: row.id, field: SEALED_FIELD },
      { ciphertext: row.tokenSealed, keyId: row.tokenKeyId },
    )
    return linkUrl(token)
  } catch (error) {
    // A lost or rotated-away key: the link still works, staff make a new one to copy it.
    logger.warn('price_sheet_link_unsealable', {
      organizationId: row.organizationId,
      linkId: row.id,
      error: error instanceof Error ? error.name : 'unknown',
    })
    return null
  }
}

async function viewOf(
  db: DbOrTx,
  row: LinkRow,
  options: { withUrl: boolean } = { withUrl: true },
  now = new Date(),
): Promise<PriceSheetLink> {
  const [creator] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, row.createdByUserId))
  const undoUntil =
    row.turnedOffAt && row.turnedOffReason === 'person'
      ? new Date(row.turnedOffAt.getTime() + UNDO_MS)
      : null
  const newer = undoUntil && undoUntil > now ? await newerLinkExists(db, row) : false
  return {
    id: row.id,
    url: row.turnedOffAt || !options.withUrl ? null : await urlOf(db, row),
    createdAt: row.createdAt.toISOString(),
    createdByName: creator?.name ?? 'Someone',
    turnedOffAt: row.turnedOffAt?.toISOString() ?? null,
    restorableUntil: undoUntil && undoUntil > now && !newer ? undoUntil.toISOString() : null,
  }
}

async function newerLinkExists(db: DbOrTx, row: LinkRow): Promise<boolean> {
  const [n] = await db
    .select({ id: priceSheetLinks.id })
    .from(priceSheetLinks)
    .where(
      and(
        eq(priceSheetLinks.organizationId, row.organizationId),
        eq(priceSheetLinks.projectId, row.projectId),
        ne(priceSheetLinks.id, row.id),
        // Compared in the database: a JS Date drops the microseconds, so the row itself (or one
        // made in the same millisecond) would otherwise count as newer. As 0055's trigger does.
        gt(
          priceSheetLinks.createdAt,
          sql`(select o.created_at from price_sheet_links o where o.id = ${row.id})`,
        ),
      ),
    )
    .limit(1)
  return Boolean(n)
}

/**
 * The project's latest link (live, or the last one turned off), for the staff panel. The address
 * is opened only for someone who may manage the link: a viewer sees that one exists, not where.
 */
export async function latestLink(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  options: { withUrl: boolean },
): Promise<PriceSheetLink | null> {
  const [row] = await db
    .select()
    .from(priceSheetLinks)
    .where(
      and(
        eq(priceSheetLinks.organizationId, organizationId),
        eq(priceSheetLinks.projectId, projectId),
      ),
    )
    .orderBy(desc(priceSheetLinks.createdAt))
    .limit(1)
  return row ? viewOf(db, row, options) : null
}

/** A new address for the project. CONFLICT `link_exists`, `no_current_list`; read-only projects too. */
export async function createLink(
  ctx: ServiceContext,
  projectId: string,
): Promise<{ link: PriceSheetLink }> {
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritableProject(tx, ctx, projectId)
    const [live] = await tx
      .select({ id: priceSheetLinks.id })
      .from(priceSheetLinks)
      .where(
        and(
          eq(priceSheetLinks.organizationId, ctx.organizationId),
          eq(priceSheetLinks.projectId, p.id),
          isNull(priceSheetLinks.turnedOffAt),
        ),
      )
    if (live)
      throw conflict(
        'link_exists',
        'This project already has a live link. Copy it, or turn it off first.',
      )
    const facts = await loadPriceSheet(tx, ctx.organizationId, p.id, new Date(), staffReader(ctx))
    if (!facts?.list) {
      throw conflict(
        'no_current_list',
        `${p.name} has no current price list. Prices can be shared once one is approved.`,
      )
    }
    const token = randomBytes(TOKEN_BYTES).toString('base64url')
    const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`)
    const id = rows[0]?.id
    if (!id) throw new Error('uuidv7() returned nothing')
    const sealed = await sealValue(
      tx,
      { organizationId: ctx.organizationId, rowId: id, field: SEALED_FIELD },
      token,
    )
    const [row] = await tx
      .insert(priceSheetLinks)
      .values({
        id,
        organizationId: ctx.organizationId,
        projectId: p.id,
        tokenHash: hashToken(token),
        tokenSealed: sealed.ciphertext,
        tokenKeyId: sealed.keyId,
        createdByUserId: ctx.user.id,
      })
      .returning()
      .catch((e: unknown) => {
        if (isUniqueViolation(e, 'price_sheet_links_one_live')) {
          throw conflict(
            'link_exists',
            'This project already has a live link. Copy it, or turn it off first.',
          )
        }
        throw e
      })
    if (!row) throw new Error('link insert returned nothing')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.price_sheet_link.created',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: { ...salesMetadata(p), linkId: row.id },
    })
    return { link: await viewOf(tx, row) }
  })
}

/** Turns the live link off at once. NOT_FOUND when there's none. Works on read-only projects. */
export async function turnOffLink(
  ctx: ServiceContext,
  projectId: string,
): Promise<{ link: PriceSheetLink }> {
  return ctx.db.transaction(async (tx) => {
    const p = await loadProject(tx, ctx, projectId, { lock: true })
    const [row] = await tx
      .update(priceSheetLinks)
      .set({ turnedOffAt: new Date(), turnedOffByUserId: ctx.user.id, turnedOffReason: 'person' })
      .where(
        and(
          eq(priceSheetLinks.organizationId, ctx.organizationId),
          eq(priceSheetLinks.projectId, p.id),
          isNull(priceSheetLinks.turnedOffAt),
        ),
      )
      .returning()
    if (!row) throw notFound('This project has no live link.')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.price_sheet_link.turned_off',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: { ...salesMetadata(p), linkId: row.id, reason: 'person' },
    })
    return { link: await viewOf(tx, row) }
  })
}

const undoTooLate = () =>
  conflict('undo_too_late', 'It’s too late to undo. Create a new link instead.')

/** Undo a person's turn-off within 15 minutes, while no newer link exists. CONFLICT `undo_too_late`. */
export async function restoreLink(
  ctx: ServiceContext,
  linkId: string,
): Promise<{ link: PriceSheetLink }> {
  const [found] = await ctx.db
    .select({ projectId: priceSheetLinks.projectId })
    .from(priceSheetLinks)
    .where(
      and(eq(priceSheetLinks.organizationId, ctx.organizationId), eq(priceSheetLinks.id, linkId)),
    )
  if (!found) throw notFound()
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritableProject(tx, ctx, found.projectId)
    const [row] = await tx
      .select()
      .from(priceSheetLinks)
      .where(
        and(eq(priceSheetLinks.organizationId, ctx.organizationId), eq(priceSheetLinks.id, linkId)),
      )
      .for('update')
    if (!row) throw notFound()
    if (!row.turnedOffAt) return { link: await viewOf(tx, row) }
    const inTime =
      row.turnedOffReason === 'person' && Date.now() - row.turnedOffAt.getTime() < UNDO_MS
    if (!inTime || (await newerLinkExists(tx, row))) throw undoTooLate()
    const [restored] = await tx
      .update(priceSheetLinks)
      .set({ turnedOffAt: null, turnedOffByUserId: null, turnedOffReason: null })
      .where(
        and(eq(priceSheetLinks.organizationId, ctx.organizationId), eq(priceSheetLinks.id, row.id)),
      )
      .returning()
      .catch((e: unknown) => {
        // The trigger's clock and ours can differ by the transaction's length.
        if (isGuardViolation(e, 'price_sheet_links_turn_off')) throw undoTooLate()
        // A newer link is live (made in the same instant, so not "newer" by the clock).
        if (isUniqueViolation(e, 'price_sheet_links_one_live')) throw undoTooLate()
        throw e
      })
    if (!restored) throw notFound()
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.price_sheet_link.restored',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: { ...salesMetadata(p), linkId: row.id },
    })
    return { link: await viewOf(tx, restored) }
  })
}

/**
 * The system turns off live links when their project or company is archived, inside the caller's
 * transaction, with an event each. Sales going away has no event to hook (a trial or override can
 * simply end), so the public route calls this on the first visit after it does. Returns how many
 * it turned off.
 */
export async function turnOffLinksFor(
  tx: DbOrTx,
  organizationId: string,
  scope: { projectIds: readonly string[] } | { entityId: string },
  reason: Exclude<LinkOffReason, 'person'>,
): Promise<number> {
  const inScope =
    'entityId' in scope
      ? inArray(
          priceSheetLinks.projectId,
          tx
            .select({ id: projects.id })
            .from(projects)
            .where(
              and(
                eq(projects.organizationId, organizationId),
                eq(projects.entityId, scope.entityId),
              ),
            ),
        )
      : scope.projectIds.length
        ? inArray(priceSheetLinks.projectId, [...scope.projectIds])
        : sql`false`
  const rows = await tx
    .update(priceSheetLinks)
    .set({ turnedOffAt: new Date(), turnedOffReason: reason })
    .where(
      and(
        eq(priceSheetLinks.organizationId, organizationId),
        isNull(priceSheetLinks.turnedOffAt),
        inScope,
      ),
    )
    .returning({ id: priceSheetLinks.id, projectId: priceSheetLinks.projectId })
  if (rows.length === 0) return 0
  const names = await tx
    .select({ id: projects.id, name: projects.name, entityId: projects.entityId })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, organizationId),
        inArray(
          projects.id,
          rows.map((r) => r.projectId),
        ),
      ),
    )
  await recordAudits(
    tx,
    rows.map((r) => {
      const p = names.find((n) => n.id === r.projectId)
      return {
        organizationId,
        action: 'sales.price_sheet_link.turned_off' as const,
        actor: SYSTEM_ACTOR,
        target: { type: 'project', id: r.projectId, label: p?.name ?? null },
        metadata: { projectId: r.projectId, entityId: p?.entityId ?? null, linkId: r.id, reason },
      }
    }),
  )
  return rows.length
}
