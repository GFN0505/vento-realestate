import {
  addDays,
  type addFxRateInput,
  type correctFxRateInput,
  FX_CURRENCIES,
  type FxCurrency,
  type FxRateRow,
  type FxRateSource,
  type LatestRates,
  lagosTodayIso,
  type listFxRatesInput,
  offeredRate,
  RATE_IN_FUTURE_MESSAGE,
  RATE_NOT_USED_MESSAGE,
  RATE_STALE_MESSAGE,
  rateChangePercent,
  rateExistsMessage,
  rateJump,
  rateJumpMessage,
  rateLabel,
  rateTargetLabel,
  rateUsedMessage,
  rateWithdrawnMessage,
  type removeFxRateInput,
  type withdrawFxRateInput,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { rawTimestamp } from '@/db/raw'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { recordAudit } from '@/modules/audit/audit.service'
import { type RateUse, rateUses } from './rates-used'

// The organization's FX rates (Finance slice 7 plan §5 "Rates", decision 0077). Rates aren't a
// company's: every read and write filters by the organization from the context, and there is no
// entity scope. Who may change one (Accounting edit with every company) is the router's guard.
// Each write runs in one transaction with its audit event. A used rate can't be corrected or
// removed, only withdrawn; the used check runs under the rate's row lock, and Record receipt
// reads the rates it compares with FOR SHARE, so a correction can't slip between a receipt
// reading a rate and committing with it.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'user' | 'member'>

const TARGET = 'fx_rate'

type Raw = {
  id: string
  currency: FxCurrency
  date: string
  rate: string
  source: FxRateSource
  note: string | null
  entered_by: string
  created_at: Date | string
  version: number
  withdrawn_at: Date | string | null
  withdrawn_by: string | null
  withdraw_reason: string | null
}

const SOURCE_ORDER = sql.raw(
  `case f.source when 'cbn_official' then 0 when 'bank' then 1 else 2 end`,
)

const SELECT = sql`
  select f.id, f.currency, f.rate_date::text as date, f.rate::text as rate, f.source::text as source,
    f.note, u.name as entered_by, f.created_at, f.version, f.withdrawn_at, w.name as withdrawn_by,
    f.withdraw_reason
  from fx_rates f
  join users u on u.id = f.entered_by_user_id
  left join users w on w.id = f.withdrawn_by_user_id`

function toRow(r: Raw, use: RateUse | undefined): FxRateRow {
  const withdrawnAt = rawTimestamp(r.withdrawn_at)
  return {
    id: r.id,
    currency: r.currency,
    date: r.date,
    rate: r.rate,
    source: r.source,
    note: r.note,
    enteredBy: r.entered_by,
    enteredAt: (rawTimestamp(r.created_at) ?? new Date(0)).toISOString(),
    version: Number(r.version),
    used: use !== undefined,
    usedBy: use?.first ?? null,
    usedCount: use?.count ?? 0,
    withdrawn: withdrawnAt
      ? { at: withdrawnAt.toISOString(), by: r.withdrawn_by ?? '', reason: r.withdraw_reason ?? '' }
      : null,
  }
}

/** The rows with their uses, "used by" named within the viewer's companies. */
async function rowsWithUses(db: DbOrTx, ctx: Ctx, rows: Raw[]) {
  const uses = await rateUses(
    db,
    ctx.organizationId,
    rows.map((r) => r.id),
    ctx.member.entityIds,
  )
  return rows.map((r) => toRow(r, uses.get(r.id)))
}

async function rowOf(db: DbOrTx, ctx: Ctx, id: string): Promise<FxRateRow> {
  const result = await db.execute<Raw>(
    sql`${SELECT} where f.organization_id = ${ctx.organizationId} and f.id = ${id}`,
  )
  const [row] = await rowsWithUses(db, ctx, result.rows)
  if (!row) throw notFound()
  return row
}

/** The rates list, newest rate date first (accounting.view). Live only unless `withdrawn`. */
export async function listFxRates(ctx: Ctx, input: z.output<typeof listFxRatesInput>) {
  const where: SQL[] = [sql`f.organization_id = ${ctx.organizationId}`]
  if (input.currency) where.push(sql`f.currency = ${input.currency}`)
  if (input.source) where.push(sql`f.source = ${input.source}`)
  if (input.from) where.push(sql`f.rate_date >= ${input.from}`)
  if (input.to) where.push(sql`f.rate_date <= ${input.to}`)
  if (!input.withdrawn) where.push(sql`f.withdrawn_at is null`)
  const filter = sql.join(where, sql` and `)
  const { limit, offset } = pageOffset(input)
  const [page, total] = await Promise.all([
    ctx.db.execute<Raw>(sql`${SELECT} where ${filter}
      order by f.rate_date desc, f.currency, ${SOURCE_ORDER}, f.withdrawn_at nulls first,
        f.created_at desc, f.id
      limit ${limit} offset ${offset}`),
    ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from fx_rates f where ${filter}`),
  ])
  const items = await rowsWithUses(ctx.db, ctx, page.rows)
  return toPage(items, input, Number(total.rows[0]?.n ?? 0))
}

type Live = { id: string; currency: string; date: string; rate: string; source: FxRateSource }

/** What Vento Real Estate offers today per currency, with the rate a week ago (accounting.view). */
export async function latestFxRates(ctx: Ctx, today: string): Promise<LatestRates> {
  const weekAgo = addDays(today, -7)
  const result = await ctx.db.execute<Live>(sql`
    select id, currency, rate_date::text as date, rate::text as rate, source::text as source
    from fx_rates
    where organization_id = ${ctx.organizationId} and withdrawn_at is null
      and rate_date between ${addDays(weekAgo, -7)} and ${today}
  `)
  const rates = result.rows
  return {
    today,
    currencies: FX_CURRENCIES.map((currency) => {
      const now = offeredRate(rates, currency, today)
      const before = offeredRate(rates, currency, weekAgo)
      return {
        currency,
        offered: now
          ? {
              id: now.id,
              rate: now.rate,
              source: now.source,
              date: now.date,
              label: rateLabel(now, today),
            }
          : null,
        weekAgo: before?.rate ?? null,
        changePercent: now && before ? rateChangePercent(now.rate, before.rate) : null,
      }
    }),
  }
}

/**
 * The live rate for the currency nearest `date` on either side (a rate added for a past day sits
 * between two), other than `exceptId`: the jump's base. Ties go to the earlier day, then CBN.
 */
async function nearestLive(
  tx: DbOrTx,
  organizationId: string,
  currency: string,
  date: string,
  exceptId: string | null,
): Promise<{ rate: string; date: string } | null> {
  const result = await tx.execute<{ rate: string; date: string }>(sql`
    select f.rate::text as rate, f.rate_date::text as date from fx_rates f
    where f.organization_id = ${organizationId} and f.currency = ${currency}
      and f.withdrawn_at is null
      ${exceptId ? sql`and f.id <> ${exceptId}` : sql``}
    order by abs(f.rate_date - ${date}::date), f.rate_date, ${SOURCE_ORDER}, f.created_at desc
    limit 1
  `)
  return result.rows[0] ?? null
}

/** CONFLICT `rate_jump` past 10% from the nearest live rate, until the person confirms it. */
async function assertNoJump(
  tx: DbOrTx,
  organizationId: string,
  r: { currency: string; date: string; rate: string; confirmJump: boolean },
  exceptId: string | null,
) {
  if (r.confirmJump) return
  const previous = await nearestLive(tx, organizationId, r.currency, r.date, exceptId)
  if (!previous) return
  const jump = rateJump(r.rate, previous.rate)
  if (!jump) return
  throw conflict(
    'rate_jump',
    rateJumpMessage({
      rate: r.rate,
      currency: r.currency,
      ...jump,
      previous,
      later: previous.date > r.date,
    }),
    { previous, percent: jump.percent },
  )
}

const auditFacts = (r: { currency: string; date: string; source: FxRateSource; rate: string }) => ({
  currency: r.currency,
  date: r.date,
  source: r.source,
  rate: r.rate,
})

/** Adds a rate (accounting.create). CONFLICT `rate_exists`, `rate_jump`; BAD_REQUEST `date_in_future`. */
export async function addFxRate(
  ctx: Ctx,
  input: z.output<typeof addFxRateInput>,
  today: string,
): Promise<FxRateRow> {
  if (input.date > today) throw badRequest('date_in_future', RATE_IN_FUTURE_MESSAGE)
  return ctx.db.transaction(async (tx) => {
    // Two adds of the same rate queue here; the second finds the first and is refused.
    const key = `fx-rate:${ctx.organizationId}:${input.currency}:${input.date}:${input.source}`
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`)
    const existing = await tx.execute<{ id: string; rate: string }>(sql`
      select id, rate::text as rate from fx_rates
      where organization_id = ${ctx.organizationId} and currency = ${input.currency}
        and rate_date = ${input.date} and source = ${input.source} and withdrawn_at is null
    `)
    const found = existing.rows[0]
    if (found) {
      throw conflict('rate_exists', rateExistsMessage({ ...input, rate: found.rate }), {
        rateId: found.id,
      })
    }
    await assertNoJump(tx, ctx.organizationId, input, null)
    const made = await tx.execute<{ id: string }>(sql`
      insert into fx_rates (organization_id, currency, rate_date, rate, source, note,
        entered_by_user_id)
      values (${ctx.organizationId}, ${input.currency}, ${input.date}, ${input.rate},
        ${input.source}, ${input.note ?? null}, ${ctx.user.id})
      returning id
    `)
    const id = made.rows[0]?.id
    if (!id) throw new Error('fx rate insert returned nothing')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.fx_rate.added',
      actor: actorOf(ctx),
      target: { type: TARGET, id, label: rateTargetLabel(input) },
      after: { rate: input.rate, note: input.note ?? null },
      metadata: auditFacts(input),
    })
    return rowOf(tx, ctx, id)
  })
}

type Locked = {
  id: string
  currency: string
  date: string
  rate: string
  source: FxRateSource
  note: string | null
  version: number
  withdrawn_at: Date | string | null
}

/**
 * The rate locked for change (NOT_FOUND outside the organization), refused when withdrawn or at
 * another version. FOR UPDATE waits for any receipt or run holding it FOR SHARE to commit, so the
 * used check after it sees that record.
 */
async function lockRate(tx: DbOrTx, ctx: Ctx, id: string, version: number): Promise<Locked> {
  const result = await tx.execute<Locked>(sql`
    select id, currency, rate_date::text as date, rate::text as rate, source::text as source,
      note, version, withdrawn_at
    from fx_rates where organization_id = ${ctx.organizationId} and id = ${id}
    for update
  `)
  const row = result.rows[0]
  if (!row) throw notFound()
  const withdrawnAt = rawTimestamp(row.withdrawn_at)
  if (withdrawnAt) {
    throw conflict('rate_withdrawn', rateWithdrawnMessage(lagosTodayIso(withdrawnAt)))
  }
  if (Number(row.version) !== version) throw conflict('stale', RATE_STALE_MESSAGE)
  return row
}

async function citationOf(tx: DbOrTx, organizationId: string, id: string) {
  return (await rateUses(tx, organizationId, [id])).get(id)
}

/** Corrects an unused rate (accounting.edit, every company). CONFLICT `rate_used`, `rate_jump`. */
export async function correctFxRate(
  ctx: Ctx,
  input: z.output<typeof correctFxRateInput>,
): Promise<FxRateRow> {
  return ctx.db.transaction(async (tx) => {
    const before = await lockRate(tx, ctx, input.id, input.version)
    const note = input.note === undefined ? before.note : input.note
    if (before.rate === input.rate && before.note === note) {
      return rowOf(tx, ctx, input.id)
    }
    const use = await citationOf(tx, ctx.organizationId, input.id)
    if (use) throw conflict('rate_used', rateUsedMessage(use.first))
    if (before.rate !== input.rate) {
      await assertNoJump(tx, ctx.organizationId, { ...before, ...input }, input.id)
    }
    await tx.execute(sql`
      update fx_rates set rate = ${input.rate}, note = ${note}, version = version + 1,
        updated_at = now()
      where organization_id = ${ctx.organizationId} and id = ${input.id}
    `)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.fx_rate.corrected',
      actor: actorOf(ctx),
      target: { type: TARGET, id: input.id, label: rateTargetLabel(before) },
      before: { rate: before.rate, note: before.note },
      after: { rate: input.rate, note },
      metadata: {
        ...auditFacts({ ...before, rate: input.rate }),
        version: Number(before.version) + 1,
      },
    })
    return rowOf(tx, ctx, input.id)
  })
}

/** Removes an unused rate (accounting.edit, every company). CONFLICT `rate_used`. */
export async function removeFxRate(
  ctx: Ctx,
  input: z.output<typeof removeFxRateInput>,
): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const before = await lockRate(tx, ctx, input.id, input.version)
    const use = await citationOf(tx, ctx.organizationId, input.id)
    if (use) throw conflict('rate_used', rateUsedMessage(use.first))
    await tx.execute(sql`
      delete from fx_rates where organization_id = ${ctx.organizationId} and id = ${input.id}
    `)
    // Nothing cited it, so no history is lost; the trail keeps what it was.
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.fx_rate.removed',
      actor: actorOf(ctx),
      target: { type: TARGET, id: input.id, label: rateTargetLabel(before) },
      before: { rate: before.rate, note: before.note },
      metadata: auditFacts(before),
    })
  })
}

/** Withdraws a used rate (accounting.edit, every company). CONFLICT `rate_not_used`. */
export async function withdrawFxRate(
  ctx: Ctx,
  input: z.output<typeof withdrawFxRateInput>,
): Promise<FxRateRow> {
  return ctx.db.transaction(async (tx) => {
    const before = await lockRate(tx, ctx, input.id, input.version)
    const use = await citationOf(tx, ctx.organizationId, input.id)
    if (!use) throw conflict('rate_not_used', RATE_NOT_USED_MESSAGE)
    // The version stays: nothing can change once withdrawn (0105's guard).
    await tx.execute(sql`
      update fx_rates set withdrawn_at = now(), withdrawn_by_user_id = ${ctx.user.id},
        withdraw_reason = ${input.reason}, updated_at = now()
      where organization_id = ${ctx.organizationId} and id = ${input.id}
    `)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.fx_rate.withdrawn',
      actor: actorOf(ctx),
      target: { type: TARGET, id: input.id, label: rateTargetLabel(before) },
      after: { reason: input.reason },
      metadata: { ...auditFacts(before), usedBy: use.first, usedCount: use.count },
    })
    return rowOf(tx, ctx, input.id)
  })
}
