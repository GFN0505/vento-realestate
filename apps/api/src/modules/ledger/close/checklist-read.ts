import {
  beforeBooksMessage,
  type CloseChecklist,
  type closeChecklistInput,
  isMonthEnd,
  lockNotStartedMessage,
  type MonthSpan,
  NOT_MONTH_END_MESSAGE,
  spanOf,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { badRequest, conflict } from '@/lib/errors'
import { type Company, companyInScopeForRead } from '../openings/round'
import { availableChecks, type ChecklistRun, runChecklist } from './checklist/run'
import { lateDeliveries } from './late'
import { waitingJournals } from './waiting'

// `close.checklist` (Finance slice 6 plan §4, §5 "Checklist"; decision 0076): the checks for the
// span a lock through `through` would cover (or, for a month already locked, that month alone),
// with the two notes, worked out on read in one consistent snapshot. Nothing is stored.

type Input = z.output<typeof closeChecklistInput>
export type ChecklistCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

export type Checked =
  | { kind: 'not_started' }
  | { kind: 'before_books'; start: string }
  | { kind: 'ready'; span: MonthSpan; run: ChecklistRun; locked: string | null; start: string }

/**
 * The span and the checks for one company, in the caller's read: not started, a month-end on or
 * before the start (nothing to check: it's inside the opening balances), or the list.
 */
export async function checksFor(
  tx: DbOrTx,
  ctx: ChecklistCtx,
  company: Company,
  through: string,
): Promise<Checked> {
  const result = await tx.execute<{
    start: string | null
    locked: string | null
    started: boolean
  }>(
    sql`select ledger_start_on::text as start, locked_through::text as locked,
        started_at is not null as started
      from books_settings
      where organization_id = ${ctx.organizationId} and entity_id = ${company.id}`,
  )
  const row = result.rows[0]
  if (!row?.start || !row.started) return { kind: 'not_started' }
  if (through <= row.start) return { kind: 'before_books', start: row.start }
  const span = spanOf(row.locked, row.start, through)
  const scope = {
    organizationId: ctx.organizationId,
    entityId: company.id,
    companyName: company.name,
    span,
    startOn: row.start,
    viewer: ctx.member,
  }
  const run = await runChecklist(tx, scope, availableChecks(ctx.features))
  return { kind: 'ready', span, run, locked: row.locked, start: row.start }
}

export async function closeChecklistOf(ctx: ChecklistCtx, input: Input): Promise<CloseChecklist> {
  if (!isMonthEnd(input.through)) throw badRequest('not_month_end', NOT_MONTH_END_MESSAGE)
  return consistentRead(ctx.db, async (tx) => {
    const company = await companyInScopeForRead(tx, ctx, input.entityId)
    const checked = await checksFor(tx, ctx, company, input.through)
    if (checked.kind === 'not_started') {
      throw conflict('books_not_started', lockNotStartedMessage(company.name))
    }
    if (checked.kind === 'before_books') {
      throw conflict('before_books', beforeBooksMessage(company.name, checked.start))
    }
    const { span, run } = checked
    const { received: _received, ...late } = await lateDeliveries(
      tx,
      ctx.organizationId,
      company.id,
      span,
    )
    const waiting = await waitingJournals(tx, ctx.organizationId, company.id, span)
    return {
      entityId: company.id,
      companyName: company.name,
      span,
      items: run.items,
      done: run.done,
      total: run.total,
      open: run.open,
      late,
      waiting: waiting.rows,
      waitingMore: waiting.more,
      waitingMoreBills: waiting.moreBills,
    }
  })
}
