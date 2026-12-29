import {
  type BooksRow,
  type BooksState,
  COMPANY_LEVEL_MESSAGE,
  dueDateText,
  isMonthEnd,
  lagosTodayIso,
  type listBooksInput,
  monthEndBefore,
  receiptRef,
  START_FROZEN_MESSAGE,
  START_NOT_PAST_MESSAGE,
  type UpdateBooksInput,
  type VatOnCosts,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { ensureLedgerReady } from './chart-setup'

// Books settings (Finance slice 3 plan §4, §5; decisions 0057, 0063 and 0064): each company's
// start date and VAT on costs, and how far its catch-up has got. Read per company in the viewer's
// scope (a company outside it is NOT_FOUND, and left out of the list). The start date is a
// month-end before today in Lagos (owner Q3), fixed once the opening balances are sent and for
// ever once the books start; VAT on costs can change at any time (Q6) and applies to bills dated
// after the change. Lock order: only the books row, FOR UPDATE (plan §6), with the ledger
// set up first in its own transaction.

export type BooksCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>

export const BOOKS_STALE_MESSAGE = 'Someone changed these settings. Check them and try again.'

type Raw = {
  entity_id: string
  company_name: string
  ledger_start_on: string | null
  opening_sent_at: string | Date | null
  started_at: string | Date | null
  locked_through: string | null
  vat_on_costs: VatOnCosts
  wht_small_company: boolean
  version: number
  catch_up_total: number | null
  catch_up_done: number
  catch_up_through: string | null
  catch_up_finished_at: string | Date | null
  catch_up_stopped_at: string | Date | null
  catch_up_stop: { label?: string; message?: string } | null
  first_receipt_on: string | null
  first_receipt_number: number | null
}

const iso = (v: string | Date | null) => (v === null ? null : new Date(v).toISOString())

function stateOf(r: Raw): BooksState {
  if (r.started_at) return 'started'
  return r.opening_sent_at ? 'sent' : 'not_started'
}

/**
 * The month-end before the company's first receipt, or before today with none (plan §5,
 * "Suggested start"), never on or after today.
 */
export function suggestedStart(firstReceiptOn: string | null, today: string): string {
  const before = monthEndBefore(today)
  if (!firstReceiptOn) return before
  const fromReceipt = monthEndBefore(firstReceiptOn)
  // ISO days compare as text; Math.min would read them as numbers.
  // biome-ignore lint/complexity/useMathMinMax: strings, not numbers
  return fromReceipt < before ? fromReceipt : before
}

export function toBooksRow(r: Raw, today: string = lagosTodayIso()): BooksRow {
  const started = r.started_at !== null
  const stop = r.catch_up_stop
  return {
    entityId: r.entity_id,
    companyName: r.company_name,
    state: stateOf(r),
    ledgerStartOn: r.ledger_start_on,
    suggestedStartOn: suggestedStart(r.first_receipt_on, today),
    firstReceiptOn: r.first_receipt_on,
    firstReceiptNumber: r.first_receipt_number === null ? null : receiptRef(r.first_receipt_number),
    vatOnCosts: r.vat_on_costs,
    whtSmallCompany: r.wht_small_company,
    startedAt: iso(r.started_at),
    lockedThrough: r.locked_through,
    catchUp: started
      ? {
          total: r.catch_up_total ?? 0,
          done: r.catch_up_done,
          through: r.catch_up_through,
          finished: r.catch_up_finished_at !== null,
          stopped:
            r.catch_up_stopped_at && stop
              ? {
                  at: iso(r.catch_up_stopped_at) ?? '',
                  label: stop.label ?? '',
                  message: stop.message ?? '',
                }
              : null,
        }
      : null,
    version: r.version,
  }
}

const ids = (list: readonly string[]) =>
  sql.join(
    list.map((v) => sql`${v}::uuid`),
    sql`, `,
  )

/** The viewer's companies (null = all), as a condition on `b.entity_id`. */
function inScope(ctx: BooksCtx): SQL {
  const limit = ctx.member.entityIds
  if (limit === null) return sql`true`
  return limit.length ? sql`b.entity_id in (${ids(limit)})` : sql`false`
}

async function rows(
  db: DbOrTx,
  ctx: BooksCtx,
  where: SQL,
  page?: { limit: number; offset: number },
) {
  const result = await db.execute<Raw>(sql`
    select b.entity_id, e.name as company_name, b.ledger_start_on::text, b.opening_sent_at,
      b.started_at, b.locked_through::text, b.vat_on_costs, b.wht_small_company, b.version, b.catch_up_total,
      b.catch_up_done, b.catch_up_through::text, b.catch_up_finished_at, b.catch_up_stopped_at,
      b.catch_up_stop, fr.received_on::text as first_receipt_on, fr.number as first_receipt_number
    from books_settings b
    join entities e on e.organization_id = b.organization_id and e.id = b.entity_id
    left join lateral (
      select r.received_on, r.number from receipts r
      where r.organization_id = b.organization_id and r.entity_id = b.entity_id
        and r.kind = 'receipt'
      order by r.received_on, r.number nulls last, r.id
      limit 1
    ) fr on true
    where b.organization_id = ${ctx.organizationId} and e.archived_at is null and ${inScope(ctx)}
      and ${where}
    order by e.name, e.id
    ${page ? sql`limit ${page.limit} offset ${page.offset}` : sql``}
  `)
  return result.rows
}

const ready = (ctx: BooksCtx, db: DbOrTx) =>
  ensureLedgerReady(db, { organizationId: ctx.organizationId, ...actorOf(ctx) })

/** The books are kept per company (decision 0060): a member limited to projects has none. */
function companyLevel(ctx: BooksCtx) {
  if (ctx.member.projectIds !== null) {
    throw forbidden('company_level_required', COMPANY_LEVEL_MESSAGE)
  }
}

/**
 * Every company in scope, by name. Sets the ledger up on first open, as the chart does, in the
 * same transaction as the read. Empty for a member limited to projects (decision 0060).
 */
export async function listBooks(ctx: BooksCtx, input: z.output<typeof listBooksInput>) {
  const empty = {
    items: [],
    page: input.page,
    pageSize: input.pageSize,
    total: 0,
    setUpNow: false,
  }
  if (ctx.member.projectIds !== null) return empty
  return ctx.db.transaction(async (tx) => {
    // Journals' company cards read this first: when it copies the chart, "Your chart is ready"
    // shows there too (the chart's own list would answer false afterwards).
    const { setUpNow } = await ready(ctx, tx)
    const offset = (input.page - 1) * input.pageSize
    const items = await rows(tx, ctx, sql`true`, { limit: input.pageSize, offset })
    const [count] = (
      await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from books_settings b
        join entities e on e.organization_id = b.organization_id and e.id = b.entity_id
        where b.organization_id = ${ctx.organizationId} and e.archived_at is null
          and ${inScope(ctx)}
      `)
    ).rows
    const today = lagosTodayIso()
    return {
      ...empty,
      items: items.map((r) => toBooksRow(r, today)),
      total: count?.n ?? 0,
      setUpNow,
    }
  })
}

/**
 * One company's books. NOT_FOUND outside the viewer's companies or the organization; FORBIDDEN
 * `company_level_required` for a member limited to projects.
 */
export async function getBooks(ctx: BooksCtx, entityId: string): Promise<BooksRow> {
  companyLevel(ctx)
  return ctx.db.transaction(async (tx) => {
    await ready(ctx, tx)
    const [row] = await rows(tx, ctx, sql`b.entity_id = ${entityId}`)
    if (!row) throw notFound()
    return toBooksRow(row)
  })
}

/** The start refusals, in the order a person fixes them (plan §4 `books.update`). */
function checkStart(current: Raw, next: string, today: string) {
  if (current.started_at) {
    const first = current.ledger_start_on ? dueDateText(current.ledger_start_on) : ''
    return conflict(
      'books_started',
      `The books for ${current.company_name} started after ${first}, so the start date is fixed.`,
    )
  }
  if (current.opening_sent_at) return conflict('start_frozen', START_FROZEN_MESSAGE)
  if (!isMonthEnd(next)) return badRequest('start_not_month_end', START_NOT_PAST_MESSAGE)
  if (next >= today) return badRequest('start_not_past', START_NOT_PAST_MESSAGE)
  return null
}

/**
 * Changes the start date, VAT on costs or the small company setting (0083). CONFLICT `stale`, `start_frozen`, `books_started`;
 * BAD_REQUEST `start_not_month_end`, `start_not_past`. Nothing changed: the row as it is, with
 * no version bump and no audit event.
 */
export async function updateBooks(ctx: BooksCtx, input: UpdateBooksInput): Promise<BooksRow> {
  companyLevel(ctx)
  // First, on its own: setting the ledger up can lock ledger_charts, which comes after
  // books_settings in the slice 2 lock order (plan §6), so it never runs under the row lock.
  await ctx.db.transaction((tx) => ready(ctx, tx))
  return ctx.db.transaction(async (tx) => {
    // The books row only, FOR UPDATE: send and execute take the company lock first, then this.
    const held = await tx.execute(sql`select 1 from books_settings
      where organization_id = ${ctx.organizationId} and entity_id = ${input.entityId} for update`)
    if (held.rows.length === 0) throw notFound()
    const [locked] = await rows(tx, ctx, sql`b.entity_id = ${input.entityId}`)
    if (!locked) throw notFound()
    if (locked.version !== input.version) throw conflict('stale', BOOKS_STALE_MESSAGE)
    const start = input.ledgerStartOn ?? locked.ledger_start_on
    const vat = input.vatOnCosts ?? locked.vat_on_costs
    // Decision 0083: the accountant's word that the company is small; each payment keeps its own.
    const small = input.whtSmallCompany ?? locked.wht_small_company
    const startChanges = start !== locked.ledger_start_on
    if (!startChanges && vat === locked.vat_on_costs && small === locked.wht_small_company) {
      return toBooksRow(locked)
    }
    if (startChanges && start) {
      const refused = checkStart(locked, start, lagosTodayIso())
      if (refused) throw refused
    }
    await tx.execute(sql`update books_settings
      set ledger_start_on = ${start}, vat_on_costs = ${vat}, wht_small_company = ${small},
        version = version + 1,
        updated_at = now()
      where organization_id = ${ctx.organizationId} and entity_id = ${input.entityId}`)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.books.updated',
      actor: actorOf(ctx),
      target: { type: 'entity', id: input.entityId, label: locked.company_name },
      before: {
        ledgerStartOn: locked.ledger_start_on,
        vatOnCosts: locked.vat_on_costs,
        whtSmallCompany: locked.wht_small_company,
      },
      after: { ledgerStartOn: start, vatOnCosts: vat, whtSmallCompany: small },
      metadata: { version: locked.version + 1 },
    })
    const [after] = await rows(tx, ctx, sql`b.entity_id = ${input.entityId}`)
    if (!after) throw notFound()
    return toBooksRow(after)
  })
}
