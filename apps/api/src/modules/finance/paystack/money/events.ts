import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { Mailer } from '@/email/mailer'
import { errorSummary } from '@/lib/error-summary'
import { logger } from '@/lib/logger'
import { deliverReceipt } from '@/modules/payments/receipt-delivery'
import type { Storage } from '@/storage'
import type { Signed } from './classify'
import { markEvent, type SettleDeps, type Settled, settleReference } from './settle'

// Processing stored Paystack events (Finance slice 12 plan §2 "Lifecycle", rules 10–11). The
// record is the queue: a claim sets attempts + 1 and the next try (1, 2, 4 … 60 minutes) BEFORE
// Paystack is called, in its own short transaction with FOR UPDATE SKIP LOCKED, so a crash leaves
// the event due later and two runners never take one event. Then settleReference, which marks the
// event verified or queued in its own transaction; ignored and failed are marked after. After 8
// tries an event stays failed with no next try, and the Paystack card counts it. Only
// `charge.success` moves money; dedicated-account, customer-identification, refund, dispute and
// transfer events are ignored with no call (kept for slice 13 and the audit).
//
// The webhook hands each new event to `processEvent` after its 200, at most 4 at a time per
// process; the rest wait for the sweep (`processDueEvents`, 100 a run within 30 s).

export type EventDeps = SettleDeps & { mailer: Mailer; storage: Storage }

export const MAX_TRIES = 8
/** A received event the follow-up may still be handling is left alone this long. */
export const FRESH_SECONDS = 30
const ACTED_ON = 'charge.success'

/** Minutes until the next try after `attempts` tries: 1, 2, 4 … capped at 60. */
export const backoffMinutes = (attempts: number) => Math.min(60, 2 ** Math.max(0, attempts - 1))

type Claimed = {
  id: string
  organization_id: string
  entity_id: string
  account_ref: string
  mode: 'test' | 'live'
  event: string
  reference: string
  payload: unknown
  attempts: number
  received_at: string
}

const RETURNING = sql`returning e.id, e.organization_id, e.entity_id, e.account_ref,
  e.mode::text as mode, e.event, e.reference, e.payload, e.attempts,
  e.received_at::text as received_at`

/**
 * Claims what's due: a fresh `received` past 30 s (at once with `fresh`: Requery runs the buyer's
 * own stored events now), or a try whose time came.
 */
function dueWhere(alias: string, fresh = false) {
  const a = sql.raw(alias)
  const age = fresh
    ? sql``
    : sql`and ${a}.received_at <= now() - make_interval(secs => ${FRESH_SECONDS})`
  return sql`${a}.status in ('received', 'failed') and ${a}.attempts < ${MAX_TRIES}
    and (${a}.next_attempt_at <= now()
      or (${a}.status = 'received' and ${a}.next_attempt_at is null ${age}))`
}

const claimSet = sql`attempts = e.attempts + 1,
  next_attempt_at = now() + make_interval(mins => least(60, power(2, e.attempts)::int)),
  updated_at = now()`

/** The one event the webhook just stored, unless another runner holds or did it. */
async function claimOne(db: DbOrTx, organizationId: string, id: string): Promise<Claimed | null> {
  const result = await db.execute<Claimed>(sql`
    update provider_events e set ${claimSet}
    where e.id = (select id from provider_events
      where organization_id = ${organizationId} and id = ${id}
        and status in ('received', 'failed') and attempts < ${MAX_TRIES}
        and (next_attempt_at is null or next_attempt_at <= now())
      for update skip locked)
    ${RETURNING}`)
  return result.rows[0] ?? null
}

export type ClaimScope = {
  organizationId?: string
  entityId?: string
  /**
   * Requery (Finance slice 12 PR 2): only one buyer's events, by the customer code or the
   * receiving account number Paystack signed, fresh ones included.
   */
  buyer?: { customerCode: string | null; accountNumber: string | null }
}

/** One buyer's events, as Paystack signed them (never trusted for money: Verify decides). */
function buyerWhere(b: ClaimScope['buyer']) {
  if (!b) return sql``
  const code = b.customerCode
    ? sql`payload->'data'->'customer'->>'customer_code' = ${b.customerCode}`
    : sql`false`
  const number = b.accountNumber
    ? sql`payload->'data'->'authorization'->>'receiver_bank_account_number' = ${b.accountNumber}`
    : sql`false`
  return sql`and (${code} or ${number})`
}

/** Up to `n` due events, oldest first, across organizations unless scoped. */
async function claimDue(db: DbOrTx, n: number, scope: ClaimScope): Promise<Claimed[]> {
  const org = scope.organizationId ? sql`and organization_id = ${scope.organizationId}` : sql``
  const entity = scope.entityId ? sql`and entity_id = ${scope.entityId}` : sql``
  const result = await db.execute<Claimed>(sql`
    update provider_events e set ${claimSet}
    where e.id in (select id from provider_events
      where ${dueWhere('provider_events', Boolean(scope.buyer))} ${org} ${entity}
        ${buyerWhere(scope.buyer)}
      order by received_at, id
      limit ${n}
      for update skip locked)
    ${RETURNING}`)
  // RETURNING keeps no order: oldest first again (an event before its later repeat).
  return [...result.rows].sort(
    (a, b) => Date.parse(a.received_at) - Date.parse(b.received_at) || (a.id < b.id ? -1 : 1),
  )
}

/** A claimed event whose tries ran out while due: given up without another call. */
async function giveUpStale(db: DbOrTx, scope: ClaimScope): Promise<number> {
  const org = scope.organizationId ? sql`and organization_id = ${scope.organizationId}` : sql``
  const entity = scope.entityId ? sql`and entity_id = ${scope.entityId}` : sql``
  const done = await db.execute(sql`update provider_events
    set status = 'failed', next_attempt_at = null, updated_at = now()
    where status in ('received', 'failed') and attempts >= ${MAX_TRIES}
      and next_attempt_at <= now() ${org} ${entity}`)
  return done.rowCount ?? 0
}

type Data = {
  id?: unknown
  amount?: unknown
  customer?: { customer_code?: unknown }
}

/** What Paystack signed about the money, to compare with Verify's answer (rule 2). */
function signedOf(payload: unknown): { signed: Signed; paystackId: string | null } {
  const data = ((payload as { data?: unknown } | null)?.data ?? {}) as Data
  const amount = data.amount
  const code = data.customer?.customer_code
  return {
    signed: {
      amountKobo:
        typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0
          ? String(amount)
          : typeof amount === 'string' && /^\d{1,16}$/.test(amount)
            ? String(Number(amount))
            : null,
      customerCode: typeof code === 'string' && code.length > 0 ? code : null,
    },
    paystackId:
      typeof data.id === 'number' || (typeof data.id === 'string' && /^\d{1,20}$/.test(data.id))
        ? String(data.id)
        : null,
  }
}

async function markFailed(db: DbOrTx, e: Claimed, error: string): Promise<void> {
  const givenUp = e.attempts >= MAX_TRIES
  await db.execute(sql`update provider_events set status = 'failed',
      error = ${error.slice(0, 200)},
      next_attempt_at = ${givenUp ? sql`null` : sql`next_attempt_at`}, updated_at = now()
    where organization_id = ${e.organization_id} and id = ${e.id}
      and status in ('received', 'failed')`)
}

export type EventOutcome = 'verified' | 'queued' | 'ignored' | 'failed'

/** Emails and stores each new receipt's PDF; a failure is logged, never thrown. */
export async function deliverAll(
  deps: Pick<EventDeps, 'db' | 'mailer' | 'storage'>,
  organizationId: string,
  receiptIds: readonly string[],
): Promise<void> {
  const ctx = { db: deps.db, organizationId, storage: deps.storage, user: null }
  for (const receiptId of receiptIds) {
    await deliverReceipt(ctx, deps.mailer, { receiptId, held: false, emailReceipt: true })
  }
}

async function settleClaimed(
  deps: EventDeps,
  e: Claimed,
  made: string[] = [],
): Promise<EventOutcome> {
  if (e.event !== ACTED_ON) {
    await markEvent(deps.db, e.organization_id, e.id, 'ignored', 'not_acted_on')
    return 'ignored'
  }
  const { signed, paystackId } = signedOf(e.payload)
  let settled: Settled
  try {
    settled = await settleReference(deps, {
      organizationId: e.organization_id,
      entityId: e.entity_id,
      accountRef: e.account_ref,
      mode: e.mode,
      reference: e.reference,
      eventId: e.id,
      paystackId,
      signed,
    })
  } catch (error) {
    logger.error('Paystack event failed to settle', {
      organizationId: e.organization_id,
      eventId: e.id,
      ...errorSummary(error),
    })
    await markFailed(deps.db, e, 'error')
    return 'failed'
  }
  if (settled.kind === 'retry') {
    const f = settled.failure
    // "paystack_pending": Paystack's own word for a payment not settled yet; else the failure.
    await markFailed(deps.db, e, f.kind === 'not_settled' ? `paystack_${f.message}` : f.kind)
    return 'failed'
  }
  if (settled.kind === 'ignored') {
    await markEvent(deps.db, e.organization_id, e.id, 'ignored', settled.why)
    return 'ignored'
  }
  if (settled.kind === 'receipted') made.push(...settled.receiptIds)
  if (settled.kind === 'receipted' && settled.fresh) {
    await deliverAll(deps, e.organization_id, settled.receiptIds)
  }
  return settled.kind === 'queued' ? 'queued' : 'verified'
}

/** At most 4 events settle at once in this process; the rest wait their turn. */
const LIMIT = 4
let running = 0
const waiting: (() => void)[] = []

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= LIMIT) await new Promise<void>((resolve) => waiting.push(resolve))
  running++
  try {
    return await work()
  } finally {
    running--
    waiting.shift()?.()
  }
}

/**
 * The webhook's follow-up for one new event, after its 200. Never rejects: whatever it misses,
 * the sweep picks up (the claim left the event due later).
 */
export async function processEvent(
  deps: EventDeps,
  organizationId: string,
  eventId: string,
): Promise<EventOutcome | 'skipped'> {
  try {
    return await slot(async () => {
      const e = await claimOne(deps.db, organizationId, eventId)
      return e ? settleClaimed(deps, e) : 'skipped'
    })
  } catch (error) {
    logger.error('Paystack event follow-up failed', {
      organizationId,
      eventId,
      ...errorSummary(error),
    })
    return 'failed'
  }
}

export type DueRun = Record<EventOutcome, number> & {
  givenUp: number
  /** The receipts the run's events made or found (Requery's "Found it"). */
  receiptIds: string[]
}

/**
 * The sweep's pass over due events (every organization unless scoped, never gated by the
 * feature: money arriving must be kept): oldest first, in claims of 10, until `limit` events or
 * `budgetMs` have gone.
 */
export async function processDueEvents(
  deps: EventDeps,
  options: { limit?: number; budgetMs?: number; scope?: ClaimScope } = {},
): Promise<DueRun> {
  const limit = options.limit ?? 100
  const budgetMs = options.budgetMs ?? 30_000
  const started = Date.now()
  const run: DueRun = {
    verified: 0,
    queued: 0,
    ignored: 0,
    failed: 0,
    givenUp: 0,
    receiptIds: [],
  }
  run.givenUp = await giveUpStale(deps.db, options.scope ?? {})
  let taken = 0
  while (taken < limit && Date.now() - started < budgetMs) {
    const batch = await claimDue(deps.db, Math.min(10, limit - taken), options.scope ?? {})
    if (batch.length === 0) break
    taken += batch.length
    for (const e of batch) run[await settleClaimed(deps, e, run.receiptIds)]++
  }
  return run
}
