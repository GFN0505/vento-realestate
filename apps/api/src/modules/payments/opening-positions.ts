import {
  allocate,
  amountNgn,
  type Currency,
  Decimal,
  lagosTodayIso,
  monthLockedNoDayMessage,
  openingPositionsLockedMessage,
  openingsWaitingMessage,
  type ScheduleInputParsed,
  type ScheduleResult,
  subscriptionRef,
  toMoneyString,
} from '@vento/shared'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { type ChunkOptions, eachChunk, inChunks } from '@/db/bulk'
import type { DbOrTx } from '@/db/client'
import { importJobs, projects, receiptAllocations, receipts, subscriptions } from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  citeOf,
  holdBooks,
  holdCitedRates,
  isBooksClosed,
  openingsWaiting,
  postOpenings,
  readBooks,
} from '@/modules/ledger/seam'
import { projectTarget } from '@/modules/projects/project-access'
import { lockForMoney, onMoneyChanged } from '@/modules/sales/seam'
import { schedulesOf } from './money-read'
import { allocatable } from './receipts.service'
import {
  checkedSchedule,
  createSchedule,
  type ScheduleSubscription,
  type SeamCtx,
} from './schedules'

// Opening positions (payments slice 3, decision 0048): what a sale imported from a sales register
// was paid before Vento Real Estate, as at a date. One `opening` receipt per subscription, in the
// plan's currency at the sale's own rate, allocated oldest due first with the shared rule. No
// number, method, account, PDF or email. The money arrived before Vento Real Estate: imported
// before the company's books start, it is part of the opening balances and posts nothing; imported
// after, each opening posts against opening balance equity, dated the start (Finance slice 2 plan
// §2), and Undo posts the mirror before it deletes them (decision 0066, owner Q1). Called by
// Sales' import inside its own transaction, after the subscriptions and schedules exist; the
// company's posting lock, then the subscriptions, are locked here first (the lock order).

type Ctx = Pick<ServiceContext, 'organizationId' | 'user'>

export type OpeningRow = {
  subscriptionId: string
  /** 2-dp text in the plan's currency, above 0 and never above what the schedule owes. */
  amount: string
  currency: Currency
  /** Paid as at (Lagos calendar day). */
  asAt: string
}

export type OpeningTotals = {
  count: number
  /** Per currency, in the order first met. */
  totals: { currency: Currency; amount: string }[]
}

const seamOf = (ctx: Ctx): SeamCtx => ({ organizationId: ctx.organizationId, actor: actorOf(ctx) })

function totalsOf(rows: readonly { amount: string; currency: string }[]): OpeningTotals {
  const by = new Map<Currency, Decimal>()
  for (const r of rows) {
    const c = r.currency as Currency
    by.set(c, (by.get(c) ?? new Decimal(0)).plus(r.amount))
  }
  return {
    count: rows.length,
    totals: [...by.entries()].map(([currency, amount]) => ({
      currency,
      amount: toMoneyString(amount),
    })),
  }
}

/**
 * Openings are dated the books' start (0090), so once a month after it is locked an import with
 * paid to date, or its Undo, can't post: the spec's words (Finance slice 6 plan §5), naming the
 * lock and the month to reopen from.
 */
async function startLocked(tx: DbOrTx, ctx: Ctx, entityId: string) {
  const books = await readBooks(tx, ctx.organizationId, entityId, { lock: false })
  const message = books?.lockedThrough
    ? openingPositionsLockedMessage(books.companyName, books.lockedThrough, books.ledgerStartOn)
    : monthLockedNoDayMessage(books?.companyName ?? 'this company')
  return conflict('books_locked', message)
}

/**
 * Posts every opening's key in one batch (the ledger's postOpenings): nothing while the books
 * haven't started, and the start-locked refusal in words for the import or its Undo.
 */
async function postAll(
  tx: DbOrTx,
  ctx: Ctx,
  entityId: string,
  event: 'imported' | 'undone',
  receiptIds: readonly string[],
): Promise<void> {
  try {
    await postOpenings(
      tx,
      { organizationId: ctx.organizationId, ...actorOf(ctx) },
      event,
      receiptIds,
    )
  } catch (error) {
    // The ledger's own refusal (no database error), so the transaction can still read.
    if (isBooksClosed(error) && reasonOf(error) === 'books_locked') {
      throw await startLocked(tx, ctx, entityId)
    }
    throw error
  }
}

/**
 * Refused while the company's opening balances wait for approval (Finance slice 3, owner Q1):
 * paid to date coming in or going out would change buyer money held after it was sent. After
 * holdBooks, before any write.
 */
async function assertNotWaiting(tx: DbOrTx, ctx: Ctx, entityId: string, undo: boolean) {
  const company = await openingsWaiting(tx, { organizationId: ctx.organizationId, entityId })
  if (company) throw conflict('openings_waiting', openingsWaitingMessage(company, undo))
}

const reasonOf = (error: unknown) => (error as { data?: { reason?: string } }).data?.reason

/** The job's project, for the audit target (NOT_FOUND unless it's this organization's). */
async function jobProject(tx: DbOrTx, ctx: Ctx, jobId: string) {
  const [p] = await tx
    .select({ id: projects.id, name: projects.name, entityId: projects.entityId })
    .from(importJobs)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, importJobs.organizationId),
        eq(projects.id, importJobs.projectId),
      ),
    )
    .where(and(eq(importJobs.organizationId, ctx.organizationId), eq(importJobs.id, jobId)))
  if (!p) throw notFound()
  return p
}

type Sale = typeof subscriptions.$inferSelect

/** The opening's rules beside the database's: the import's own open sale, its currency, its dates. */
function checkRow(row: OpeningRow, s: Sale | undefined, jobId: string, today: string): Sale {
  if (!s) throw notFound()
  const ref = subscriptionRef(s.number)
  // The database ties an opening to a job (receipts_kind_fields) but not to its sale's job: this
  // check is the only thing keeping one import's paid to date off another import's sale.
  if (s.importJobId !== jobId) {
    throw conflict('not_imported', `${ref} wasn't added by this import.`)
  }
  if (!['offered', 'active', 'completed'].includes(s.status)) {
    throw conflict('subscription_closed', `${ref} is ${s.status}.`)
  }
  if (row.currency !== s.currency) {
    throw conflict(
      'wrong_currency',
      `${ref} is in ${s.currency}. Bring paid to date in ${s.currency}.`,
    )
  }
  if (!new Decimal(row.amount).gt(0)) {
    throw badRequest('opening_invalid', `Paid to date on ${ref} must be above 0.`)
  }
  if (row.asAt < s.subscribedOn || row.asAt > today) {
    throw badRequest(
      'opening_invalid',
      `Paid as at on ${ref} must fall between its subscription date and today.`,
    )
  }
  return s
}

/**
 * Writes each sale's opening position and its allocations, then lets Sales move a fully paid sale
 * to completed. BAD_REQUEST `paid_over_total` when an amount is more than the schedule owes.
 * Writes one audit event (counts and totals only) when anything was written.
 */
export async function importOpeningPositions(
  tx: DbOrTx,
  ctx: Ctx,
  jobId: string,
  rows: readonly OpeningRow[],
  options: { today?: string } & ChunkOptions = {},
): Promise<OpeningTotals & { completed: string[] }> {
  if (rows.length === 0) return { count: 0, totals: [], completed: [] }
  const today = options.today ?? lagosTodayIso()
  const seam = seamOf(ctx)
  const ids = rows.map((r) => r.subscriptionId)
  if (new Set(ids).size !== ids.length) {
    throw badRequest('opening_invalid', 'Each sale takes one paid-to-date figure.')
  }
  const p = await jobProject(tx, ctx, jobId)
  await holdBooks(tx, ctx.organizationId, p.entityId)
  await assertNotWaiting(tx, ctx, p.entityId, false)
  await lockForMoney(tx, seam, ids)
  const sales = await tx
    .select()
    .from(subscriptions)
    .where(
      and(eq(subscriptions.organizationId, ctx.organizationId), inArray(subscriptions.id, ids)),
    )
  const byId = new Map(sales.map((s) => [s.id, s]))
  const schedules = await schedulesOf(tx, ctx.organizationId, ids, today)
  const planned = rows.map((row) => {
    const s = checkRow(row, byId.get(row.subscriptionId), jobId, today)
    const allocation = allocate(allocatable(schedules.get(s.id) ?? []), row.amount)
    if (allocation.credit !== '0.00') {
      throw badRequest(
        'paid_over_total',
        `Paid to date on ${subscriptionRef(s.number)} is more than its price. Check the figure.`,
      )
    }
    return { row, s, allocation }
  })
  const openingRows = planned.map(({ row, s }) => ({
    organizationId: ctx.organizationId,
    entityId: s.entityId,
    subscriptionId: s.id,
    contactId: s.contactId,
    kind: 'opening' as const,
    number: null,
    receivedOn: row.asAt,
    amount: row.amount,
    currency: s.currency,
    fxRate: s.fxRate,
    fxRateSource: s.fxRateSource,
    fxRateDate: s.fxRateDate,
    amountNgn: s.fxRate ? amountNgn(row.amount, s.fxRate) : row.amount,
    method: null,
    status: 'recorded' as const,
    recordedByUserId: ctx.user.id,
    // Nothing is printed for an opening; the shape says what it is.
    snapshot: { kind: 'opening', asAt: row.asAt },
    importJobId: jobId,
  }))
  // The sale's rate they copy is already a use; held anyway, as every rate copy is (decision 0077).
  await holdCitedRates(tx, ctx.organizationId, openingRows.map(citeOf))
  // In chunks: a 2,000-sale import binds more than Postgres' 65,535 parameters in one statement.
  const made = await inChunks(
    openingRows,
    (batch) =>
      tx
        .insert(receipts)
        .values(batch)
        .returning({ id: receipts.id, subscriptionId: receipts.subscriptionId }),
    options,
  )
  const receiptOf = new Map(made.map((m) => [m.subscriptionId, m.id]))
  const allocations = planned.flatMap(({ s, allocation }) => {
    const receiptId = receiptOf.get(s.id)
    if (!receiptId) throw new Error(`opening for ${s.id} was not written`)
    return allocation.lines.map((l) => ({
      organizationId: ctx.organizationId,
      receiptId,
      subscriptionId: s.id,
      scheduleRowId: l.scheduleRowId,
      amount: l.amount,
      currency: s.currency,
    }))
  })
  await eachChunk(allocations, (batch) => tx.insert(receiptAllocations).values(batch), options)
  await postAll(
    tx,
    ctx,
    p.entityId,
    'imported',
    made.map((m) => m.id),
  )
  const totals = totalsOf(rows)
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.opening_position.imported',
    actor: actorOf(ctx),
    target: projectTarget(p),
    metadata: { jobId, projectId: p.id, entityId: p.entityId, ...totals },
  })
  const moved = await onMoneyChanged(tx, seam, ids, today)
  return { ...totals, completed: moved.completed }
}

/**
 * Removes the job's opening positions and their allocations, inside the transaction that sets the
 * job `undone` with undone_at = now() (the database refuses the deletes anywhere else), after
 * posting each one's mirror when the company's books have started (a fresh `undone_covered`
 * entry, dated the start, when its paid to date is inside the opening balances; owner Q2). Refused
 * while the company's opening balances wait for approval (Q1). Sales' Undo has already
 * refused when anything depends on the import, journal lines included (`postedNaming`).
 */
export async function undoOpeningPositions(
  tx: DbOrTx,
  ctx: Ctx,
  jobId: string,
): Promise<OpeningTotals> {
  const openings = await tx
    .select({
      id: receipts.id,
      subscriptionId: receipts.subscriptionId,
      amount: receipts.amount,
      currency: receipts.currency,
      asAt: receipts.receivedOn,
    })
    .from(receipts)
    .where(
      and(
        eq(receipts.organizationId, ctx.organizationId),
        eq(receipts.importJobId, jobId),
        eq(receipts.kind, 'opening'),
      ),
    )
    .orderBy(asc(receipts.subscriptionId))
  if (openings.length === 0) return { count: 0, totals: [] }
  const p = await jobProject(tx, ctx, jobId)
  await holdBooks(tx, ctx.organizationId, p.entityId)
  await assertNotWaiting(tx, ctx, p.entityId, true)
  await lockForMoney(tx, seamOf(ctx), [...new Set(openings.map((o) => o.subscriptionId))])
  const ids = openings.map((o) => o.id)
  // The mirror first, while the sale and buyer it names still exist (0066's insert guard).
  await postAll(tx, ctx, p.entityId, 'undone', ids)
  await tx
    .delete(receiptAllocations)
    .where(
      and(
        eq(receiptAllocations.organizationId, ctx.organizationId),
        inArray(receiptAllocations.receiptId, ids),
      ),
    )
  await tx
    .delete(receipts)
    .where(and(eq(receipts.organizationId, ctx.organizationId), inArray(receipts.id, ids)))
  const totals = totalsOf(openings)
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.opening_position.undone',
    actor: actorOf(ctx),
    target: projectTarget(p),
    // What was removed, sale by sale (ids and figures only, no buyer details).
    metadata: {
      jobId,
      projectId: p.id,
      entityId: p.entityId,
      ...totals,
      openings: openings.map((o) => ({
        subscriptionId: o.subscriptionId,
        amount: o.amount,
        currency: o.currency,
        asAt: o.asAt,
      })),
    },
  })
  return totals
}

/**
 * Version 1 of an imported sale's schedule: built on the server from the import's own figures
 * (BAD_REQUEST `schedule_invalid` with the schedule's words), with no charges, and written with
 * its digest. The deferred `schedule_rows_balance` checks the total at commit.
 */
export async function createImportedSchedule(
  tx: DbOrTx,
  ctx: SeamCtx,
  sub: ScheduleSubscription,
  input: ScheduleInputParsed,
): Promise<ScheduleResult> {
  const built = checkedSchedule({ ...input, charges: [] })
  return createSchedule(tx, ctx, sub, {
    input: { ...input, charges: [] },
    digest: built.digest,
    chargeIds: [],
  })
}
