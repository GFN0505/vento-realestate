import {
  DEFAULT_DISCOUNT_LIMIT_PERCENT,
  hasPermission,
  type SalesSettings,
  type updateSalesSettingsInput,
} from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { salesSettings } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { lastChangedBy } from './sales-access'

// Settings → Sales (plan §2, question 10): slice 1 stores only the discount limit, used from
// slice 3. One row per organization once saved; no row means the defaults (version 0). A product
// setting, not a statutory rule. Changing it is organization-wide: Settings edit with every
// company (the router).

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

const ORGANIZATION_TARGET = 'organization'

function canEdit(ctx: Ctx): boolean {
  return (
    hasPermission(ctx.member.permissions, 'settings', 'edit') &&
    ctx.member.entityIds === null &&
    ctx.member.projectIds === null
  )
}

async function rowOf(db: DbOrTx, organizationId: string, lock = false) {
  const query = db
    .select({
      discountLimitPercent: salesSettings.discountLimitPercent,
      version: salesSettings.version,
    })
    .from(salesSettings)
    .where(eq(salesSettings.organizationId, organizationId))
  const [row] = lock ? await query.for('update') : await query
  return row ?? null
}

export async function getSalesSettings(ctx: Ctx): Promise<SalesSettings> {
  const row = await rowOf(ctx.db, ctx.organizationId)
  return {
    discountLimitPercent: row?.discountLimitPercent ?? DEFAULT_DISCOUNT_LIMIT_PERCENT,
    version: row?.version ?? 0,
    can: { edit: canEdit(ctx) },
  }
}

async function staleSettings(db: DbOrTx, organizationId: string) {
  const name = await lastChangedBy(db, organizationId, {
    type: ORGANIZATION_TARGET,
    id: organizationId,
  })
  return conflict(
    'stale',
    `${name} changed the sales settings a moment ago. Check the latest, then save again.`,
    { changedByName: name },
  )
}

/** Save the discount limit. The version must be the one loaded (0 before the first save). */
export async function updateSalesSettings(
  ctx: ServiceContext,
  input: z.output<typeof updateSalesSettingsInput>,
): Promise<SalesSettings> {
  return ctx.db.transaction(async (tx) => {
    const row = await rowOf(tx, ctx.organizationId, true)
    if ((row?.version ?? 0) !== input.expectedVersion) {
      throw await staleSettings(tx, ctx.organizationId)
    }
    const before = row?.discountLimitPercent ?? DEFAULT_DISCOUNT_LIMIT_PERCENT
    if (before === input.discountLimitPercent && row) return getSalesSettings({ ...ctx, db: tx })
    if (row) {
      await tx
        .update(salesSettings)
        .set({
          discountLimitPercent: input.discountLimitPercent,
          version: sql`${salesSettings.version} + 1`,
          updatedByUserId: ctx.user.id,
        })
        .where(eq(salesSettings.organizationId, ctx.organizationId))
    } else {
      // A unique violation would abort the transaction (25P02 on the next statement), so a
      // concurrent first save is told apart by an empty returning instead.
      const inserted = await tx
        .insert(salesSettings)
        .values({
          organizationId: ctx.organizationId,
          discountLimitPercent: input.discountLimitPercent,
          updatedByUserId: ctx.user.id,
        })
        .onConflictDoNothing({ target: salesSettings.organizationId })
        .returning({ id: salesSettings.id })
      if (inserted.length === 0) throw await staleSettings(tx, ctx.organizationId)
    }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.settings.updated',
      actor: actorOf(ctx),
      target: { type: ORGANIZATION_TARGET, id: ctx.organizationId, label: ctx.organizationName },
      before: { discountLimitPercent: before },
      after: { discountLimitPercent: input.discountLimitPercent },
    })
    return getSalesSettings({ ...ctx, db: tx })
  })
}
