import { ORPCError } from '@orpc/server'
import {
  isMonthEnd,
  LOCK_MANY_FAILED_MESSAGE,
  LOCK_MANY_HIDDEN_MESSAGE,
  LOCK_MANY_HIDDEN_NAME,
  type LockManyInput,
  type LockManyResult,
  lagosTodayIso,
  lockManyNotice,
  monthLabel,
  NOT_MONTH_END_MESSAGE,
} from '@vento/shared'
import { badRequest } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { assertCompanyLevel, companyInScopeForRead } from '../openings/round'
import { type LockCtx, lockOne } from './lock'

// **Lock many** from All companies (Finance slice 6 plan §5 "Lock many", owner Q7): each company,
// in the order sent, locks on its own (its checklist in its own read, its own write transaction),
// so one company's refusal or wait never holds the others back. One reason serves every company
// that has open items; one with none keeps no reason. A company that can't lock is skipped with
// the same words a single lock would give; one outside the member's companies (or another
// organization's) is skipped without its name. Up to 50 companies a call (lockManyInput).

type Row = LockManyResult['results'][number]

const hidden = (entityId: string): Row => ({
  entityId,
  companyName: LOCK_MANY_HIDDEN_NAME,
  outcome: 'skipped',
  message: LOCK_MANY_HIDDEN_MESSAGE,
})

async function lockEach(
  ctx: LockCtx,
  input: LockManyInput,
  c: LockManyInput['companies'][number],
  today: string,
): Promise<Row> {
  try {
    const { company } = await lockOne(
      ctx,
      {
        entityId: c.entityId,
        through: input.through,
        seenLockedThrough: c.seenLockedThrough,
        seenOpen: c.seenOpen,
        seenItems: c.seenItems,
        reason: input.reason,
      },
      today,
      { reasonOnlyIfOpen: true },
    )
    return { entityId: c.entityId, companyName: company.name, outcome: 'locked', message: null }
  } catch (error) {
    // Anything unexpected is that company's row, so the companies already locked still report.
    if (!(error instanceof ORPCError)) return failed(ctx, c.entityId, error)
    if (error.code === 'NOT_FOUND') return hidden(c.entityId)
    // A project-limited member is refused for the whole call, before any company.
    if (error.code === 'FORBIDDEN') throw error
    const reason = (error.data as { reason?: string } | undefined)?.reason
    const name = await companyName(ctx, c.entityId)
    return {
      entityId: c.entityId,
      companyName: name,
      outcome: reason === 'already_locked' ? 'already' : 'skipped',
      message: error.message,
    }
  }
}

async function failed(ctx: LockCtx, entityId: string, error: unknown): Promise<Row> {
  logger.error('lock many: a company failed', {
    entityId,
    error: error instanceof Error ? error.message : String(error),
  })
  const name = await companyName(ctx, entityId).catch(() => LOCK_MANY_HIDDEN_NAME)
  return { entityId, companyName: name, outcome: 'skipped', message: LOCK_MANY_FAILED_MESSAGE }
}

/** The name of a company already known to be in scope (a refusal past the scope check). */
async function companyName(ctx: LockCtx, entityId: string): Promise<string> {
  return (await companyInScopeForRead(ctx.db, ctx, entityId)).name
}

export async function lockMany(
  ctx: LockCtx,
  input: LockManyInput,
  today: string = lagosTodayIso(),
): Promise<LockManyResult> {
  assertCompanyLevel(ctx)
  if (!isMonthEnd(input.through)) throw badRequest('not_month_end', NOT_MONTH_END_MESSAGE)
  const results: Row[] = []
  const seen = new Set<string>()
  for (const c of input.companies) {
    // A company sent twice is locked (or skipped) once, with one row.
    if (seen.has(c.entityId)) continue
    seen.add(c.entityId)
    results.push(await lockEach(ctx, input, c, today))
  }
  const locked = results.filter((r) => r.outcome === 'locked')
  const skipped = results.filter((r) => r.outcome === 'skipped').length
  return {
    results,
    notice: lockManyNotice(
      monthLabel(input.through),
      { count: locked.length, name: locked[0]?.companyName ?? null },
      skipped,
    ),
  }
}
