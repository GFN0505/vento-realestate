import { randomUUID } from 'node:crypto'
import {
  addDays,
  lagosTodayIso,
  SETTLEMENT_ENDED_DAYS,
  SETTLEMENT_REREAD_DAYS,
  SETTLEMENT_UNPLACED_DAYS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { paystackFor } from '@/integrations/paystack/client'
import type {
  GatewayFailure,
  GatewayPage,
  GatewayResult,
  PaystackGateway,
  PaystackSettlement,
  SettlementTransaction,
} from '@/integrations/paystack/gateway'
import { errorSummary } from '@/lib/error-summary'
import { logger } from '@/lib/logger'
import { deliverAll, type EventDeps } from '../money/events'
import { type Lineage, type LineageKey, lineageKey } from '../money/lineage'
import { flagRejected, type SettleDeps, settleReference } from '../money/settle'
import { textArray } from './arrays'
import { storeSettlement } from './store'

// Reading one Paystack account's settlements (Finance slice 13 plan §2 rules 2–3, decision 0092):
// `finance paystack-settlements` hourly from cron, reading each lineage once a day from 06:00
// Lagos (and again whenever its backoff passes), and **Read settlements now** for one company. Never gated by a feature flag: money that moved is recorded whatever the flag.
//   1. Claim the lineage's pull row with a 10-minute lease (FOR UPDATE SKIP LOCKED in a short
//      transaction): two runs never read one account at once, and a crash leaves it free later.
//   2. List every page of the account's successful settlements from the last stored settlement
//      date less 7 days (first run: the lineage's first transaction, else when it connected) to
//      Lagos today. Already stored ones are skipped; the re-read never doubles one (its unique key).
//   3. For each new one, read every page of its payments (reference and amounts only). A reference
//      Vento has no transaction for goes through settleReference first (verified, then receipted
//      or queued, 0089). One still unplaced keeps the settlement unstored this run, until 3 days
//      after its date, when it is stored `unknown`.
//   4. Store it (store.ts) in its own transaction.
// No network call is made inside a transaction. Calls are paced at 5 a second, Verify included. A
// 429, a 5xx or a timeout backs the pull off (1, 2, 4 … 60 minutes) and keeps what was stored; a
// 401 flags the live connection `key_rejected`, as slice 11's runner does. One settlement Paystack
// won't list, or that can't be stored, is logged by its Paystack id and left for the next run
// while the rest carry on. It never throws to its caller.

/** Settlements and their payments are read this many a page (Paystack's largest is *unverified*). */
export const SETTLEMENT_PAGE_SIZE = 100
/** Paced as slice 11's runner: 5 calls a second. */
const CALL_GAP_MS = 200
const LEASE_MINUTES = 10
/** How long one lineage's read may run before it stops for the next run (60 s; plan §5). */
const BUDGET_MS = 60_000

export type PullDeps = SettleDeps &
  Partial<Pick<EventDeps, 'mailer' | 'storage'>> & {
    /** Waits between calls (tests pass a no-op). */
    sleep?: (ms: number) => Promise<void>
    budgetMs?: number
    now?: () => Date
  }

export type PullOutcome = 'done' | 'busy' | 'no_connection' | 'key_rejected' | 'failed' | 'budget'

export type PullRun = {
  outcome: PullOutcome
  /** Settlements stored this run. */
  stored: number
  /** Of them, flagged (anything but `agrees`). */
  flagged: number
  /** Left for a later run: a payment not placed yet. */
  waiting: number
  /** Payments Vento hadn't heard of, placed through settleReference. */
  placed: number
}

const empty = (outcome: PullOutcome): PullRun => ({
  outcome,
  stored: 0,
  flagged: 0,
  waiting: 0,
  placed: 0,
})

const sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Minutes until the next try after `failures` failures: 1, 2, 4 … capped at 60. */
export const pullBackoffMinutes = (failures: number) => Math.min(60, 2 ** Math.max(0, failures - 1))

/** Pages read of one list at most: a Paystack answer that never ends can't hold a run. */
const MAX_PAGES = 200

/** The pull row exists (one per lineage and mode), so a claim and Read now have one to update. */
export async function ensurePullRow(db: DbOrTx, l: Lineage): Promise<void> {
  await db.execute(sql`insert into paystack_settlement_pulls (organization_id, entity_id,
      account_ref, mode)
    values (${l.organizationId}, ${l.entityId}, ${l.accountRef}, ${l.mode})
    on conflict on constraint paystack_settlement_pulls_lineage_unique do nothing`)
}

type Lease = { token: string; failures: number }

const lineageWhere = (l: Lineage) => sql`organization_id = ${l.organizationId}
  and entity_id = ${l.entityId} and account_ref = ${l.accountRef} and mode = ${l.mode}`

/**
 * Takes the lineage's lease: free (none, or past), and not backing off unless `force` (Read now
 * cleared it). Null when another run holds it or it is backing off. The token is this run's:
 * only it may write how the run went (release).
 */
async function claim(db: DbOrTx, l: Lineage, force: boolean): Promise<Lease | null> {
  await ensurePullRow(db, l)
  const token = randomUUID()
  const due = force ? sql`` : sql`and (next_at is null or next_at <= now())`
  const r = await db.execute<{ failures: number }>(sql`
    update paystack_settlement_pulls p
    set lease_until = now() + make_interval(mins => ${LEASE_MINUTES}), lease_token = ${token},
      last_tried_at = case when ${force} then p.last_tried_at else now() end, updated_at = now()
    where p.id = (select id from paystack_settlement_pulls
      where ${lineageWhere(l)} and (lease_until is null or lease_until <= now()) ${due}
      for update skip locked)
    returning p.failures`)
  const row = r.rows[0]
  return row ? { token, failures: row.failures } : null
}

/**
 * The run's end, written only while the lease is still this run's: freed, and how it went. A
 * failure counts up and backs off by pullBackoffMinutes (the one rule, here and in tests); a run
 * that finished with settlements it couldn't read keeps their words in `last_error`.
 */
async function release(
  db: DbOrTx,
  l: Lineage,
  lease: Lease,
  o: { ok: true; words: string | null } | { ok: false; words: string },
) {
  const mine = sql`${lineageWhere(l)} and lease_token = ${lease.token}`
  if (o.ok) {
    await db.execute(sql`update paystack_settlement_pulls set lease_until = null,
        lease_token = null, next_at = null, last_ok_at = now(), failures = 0,
        last_error = ${o.words}, updated_at = now()
      where ${mine}`)
    return
  }
  const failures = Math.min(lease.failures + 1, 1000)
  await db.execute(sql`update paystack_settlement_pulls set lease_until = null,
      lease_token = null, failures = ${failures},
      next_at = now() + make_interval(mins => ${pullBackoffMinutes(failures)}),
      last_error = ${o.words.slice(0, 200)}, updated_at = now()
    where ${mine}`)
}

/** The window's first day: the last stored settlement less 7 days, else the lineage's first money. */
async function windowFrom(db: DbOrTx, l: Lineage, today: string): Promise<string> {
  const r = await db.execute<{
    last: string | null
    first: string | null
    connected: string | null
  }>(
    sql`select
      (select max(settled_on)::text from paystack_settlements where ${lineageWhere(l)}) as last,
      (select min(received_on)::text from paystack_transactions where ${lineageWhere(l)}) as first,
      (select (min(coalesce(approved_at, created_at)) at time zone 'Africa/Lagos')::date::text
        from paystack_connections where ${lineageWhere(l)}) as connected`,
  )
  const row = r.rows[0]
  if (row?.last) return addDays(row.last, -SETTLEMENT_REREAD_DAYS)
  return [row?.first, row?.connected].filter((d): d is string => !!d).sort()[0] ?? today
}

type Connection = { connectionId: string; bankAccountId: string; gatewayAccountId: string }

/** The connection the key belongs to, with its *Settles to* and the lineage's gateway. */
async function connectionOf(db: DbOrTx, l: Lineage, key: LineageKey): Promise<Connection | null> {
  if (!key.gatewayAccountId) return null
  const r = await db.execute<{ settlement_account_id: string }>(sql`
    select settlement_account_id from paystack_connections
    where organization_id = ${l.organizationId} and id = ${key.connectionId}`)
  const bank = r.rows[0]?.settlement_account_id
  return bank
    ? {
        connectionId: key.connectionId,
        bankAccountId: bank,
        gatewayAccountId: key.gatewayAccountId,
      }
    : null
}

/** The run stops: Paystack refused the key, or is down or asking us to slow down. */
class Stop extends Error {
  constructor(
    readonly failure: Pick<GatewayFailure, 'kind' | 'message'>,
    readonly outcome: PullOutcome,
  ) {
    super(failure.message)
  }
}

/** One settlement can't be read (Paystack refused or doesn't know it): the rest carry on. */
class Skip extends Error {}

const stopsTheRun = (kind: string) =>
  kind === 'rejected' || kind === 'limited' || kind === 'unavailable'

type Caller = {
  call<T>(run: (g: PaystackGateway) => Promise<GatewayResult<T>>): Promise<T>
  pause(): Promise<void>
}

/**
 * Every call paced (5 a second, settleReference's Verify included) and checked: a refused key,
 * a 429 or Paystack down stops the run (Stop); any other refusal skips the settlement (Skip).
 */
function caller(gateway: PaystackGateway, deps: PullDeps): Caller {
  let first = true
  const sleep = deps.sleep ?? sleepFor
  const pause = async () => {
    if (!first) await sleep(CALL_GAP_MS)
    first = false
  }
  return {
    pause,
    async call(run) {
      await pause()
      const r = await run(gateway)
      if (r.ok) return r.data
      if (stopsTheRun(r.kind)) throw new Stop(r, r.kind === 'rejected' ? 'key_rejected' : 'failed')
      throw new Skip(r.kind)
    },
  }
}

/**
 * Every page: on while Paystack's `meta` says there are more, or a page comes back full (its
 * meta is not trusted to be there), up to 200 pages. Items it couldn't parse are counted.
 */
async function everyPage<T>(
  c: Caller,
  perPage: number,
  read: (g: PaystackGateway, page: number) => Promise<GatewayResult<GatewayPage<T>>>,
): Promise<{ items: T[]; skipped: number }> {
  const items: T[] = []
  let skipped = 0
  for (let page = 1; page <= MAX_PAGES; page++) {
    const p = await c.call((g) => read(g, page))
    items.push(...p.items)
    skipped += p.skipped
    const seen = p.items.length + p.skipped
    const more = (p.pageCount !== null && page < p.pageCount) || seen >= perPage
    if (!more || seen === 0) break
  }
  return { items, skipped }
}

/** References Vento has no transaction for, on this lineage and mode. */
async function unknownOf(db: DbOrTx, l: Lineage, lines: readonly SettlementTransaction[]) {
  const refs = [...new Set(lines.map((x) => x.reference))]
  if (refs.length === 0) return []
  const r = await db.execute<{ reference: string }>(sql`
    select reference from paystack_transactions
    where ${lineageWhere(l)} and reference = any(${textArray(refs)})`)
  const known = new Set(r.rows.map((x) => x.reference))
  return refs.filter((x) => !known.has(x))
}

/**
 * Verified and placed (receipts or a queue row), or not placed yet. Paced like every call. A
 * 429, Paystack down or a refused key stops the run, so an outage never makes a settlement
 * `unknown`; Paystack not knowing the payment (yet) leaves it unplaced. Receipts are emailed.
 */
async function place(deps: PullDeps, c: Caller, l: Lineage, reference: string): Promise<boolean> {
  await c.pause()
  const settled = await settleReference(deps, { ...l, reference })
  if (settled.kind === 'retry') {
    const kind = settled.failure.kind
    if (kind !== 'not_settled' && stopsTheRun(kind)) {
      const failure = { kind, message: settled.failure.message }
      throw new Stop(failure, kind === 'rejected' ? 'key_rejected' : 'failed')
    }
    return false
  }
  if (settled.kind === 'receipted') {
    if (settled.fresh && deps.mailer && deps.storage) {
      await deliverAll(
        { db: deps.db, mailer: deps.mailer, storage: deps.storage },
        l.organizationId,
        settled.receiptIds,
      ).catch(() => undefined)
    }
    return true
  }
  return settled.kind === 'queued'
}

async function storedIds(db: DbOrTx, l: Lineage, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const r = await db.execute<{ paystack_id: string }>(sql`
    select paystack_id from paystack_settlements
    where ${lineageWhere(l)} and paystack_id = any(${textArray(ids)})`)
  return new Set(r.rows.map((x) => x.paystack_id))
}

/** One settlement: its payments read, unknowns placed, then stored (or left for a later run). */
async function one(
  deps: PullDeps,
  c: Caller,
  l: Lineage,
  conn: Connection,
  s: PaystackSettlement,
  run: PullRun,
  today: string,
) {
  const read = await everyPage(c, SETTLEMENT_PAGE_SIZE, (g, page) =>
    g.listSettlementTransactions(s.id, { page, perPage: SETTLEMENT_PAGE_SIZE }),
  )
  // A payment line we couldn't read would make the check wrong: the settlement waits.
  if (read.skipped > 0) throw new Skip('unreadable payment')
  const lines = read.items
  let unplaced = 0
  for (const reference of await unknownOf(deps.db, l, lines)) {
    if (await place(deps, c, l, reference)) run.placed++
    else unplaced++
  }
  const settledOn = lagosTodayIso(new Date(s.settlementDate))
  if (unplaced > 0 && today < addDays(settledOn, SETTLEMENT_UNPLACED_DAYS)) {
    run.waiting++
    return
  }
  const stored = await deps.db.transaction((tx) =>
    storeSettlement(tx, { ...l, ...conn, settlement: s, lines }),
  )
  if (stored.kind === 'stored') {
    run.stored++
    if (stored.check !== 'agrees') run.flagged++
  }
}

/**
 * Reads one lineage's settlements. `force`: Read settlements now (the backoff is skipped). Never
 * throws: a database failure anywhere is logged (ids only) and answered `failed`. Test-mode money
 * is never read where live keys are on (slice 12 rule 4): a test payout never reaches real books.
 */
export async function readSettlements(
  deps: PullDeps,
  l: Lineage,
  o: { force?: boolean } = {},
): Promise<PullRun> {
  if (deps.liveKeys && l.mode === 'test') return empty('no_connection')
  let lease: Lease | null = null
  let key: LineageKey | null = null
  const run = empty('done')
  try {
    key = await lineageKey(deps.db, l)
    const conn = key ? await connectionOf(deps.db, l, key) : null
    const secretKey = key?.secretKey
    if (!key || !secretKey || !conn) return empty('no_connection')
    lease = await claim(deps.db, l, o.force === true)
    if (!lease) return empty('busy')
    const problems = await readAll(deps, l, { ...key, secretKey }, conn, run)
    const words = problems > 0 ? settlementsSkippedWords(problems) : null
    await release(deps.db, l, lease, { ok: true, words })
    return run
  } catch (error) {
    return await failed(deps, l, key, lease, run, error)
  }
}

async function readAll(
  deps: PullDeps,
  l: Lineage,
  key: LineageKey & { secretKey: NonNullable<LineageKey['secretKey']> },
  conn: Connection,
  run: PullRun,
): Promise<number> {
  const now = deps.now ?? (() => new Date())
  const started = now().getTime()
  const budget = deps.budgetMs ?? BUDGET_MS
  const gateway = await paystackFor(
    deps.db,
    { organizationId: l.organizationId, id: key.connectionId, secretKey: key.secretKey },
    { transport: deps.transport },
  )
  const c = caller(gateway, deps)
  const today = deps.today ?? lagosTodayIso(now())
  const from = await windowFrom(deps.db, l, today)
  let problems = 0
  const listed = await everyPage(c, SETTLEMENT_PAGE_SIZE, (g, page) =>
    g.listSettlements({ from, to: today, page, perPage: SETTLEMENT_PAGE_SIZE }),
  ).catch((error: unknown) => {
    if (error instanceof Skip) throw new Stop({ kind: 'refused', message: error.message }, 'failed')
    throw error
  })
  problems += listed.skipped
  // Paystack's `status=success` filter, checked again; a test payout never settles live money.
  const settlements = listed.items.filter((s) => s.status === 'success' && s.domain === l.mode)
  const done = await storedIds(
    deps.db,
    l,
    settlements.map((s) => s.id),
  )
  // Oldest first, so the window's start moves forward as they are stored.
  const fresh = settlements
    .filter((s) => !done.has(s.id))
    .sort((a, b) => Date.parse(a.settlementDate) - Date.parse(b.settlementDate))
  for (const s of fresh) {
    if (now().getTime() - started > budget) {
      run.outcome = 'budget'
      break
    }
    try {
      await one(deps, c, l, conn, s, run, today)
    } catch (error) {
      if (error instanceof Stop) throw error
      // One settlement that can't be read or stored never holds up the rest.
      problems++
      logger.warn('paystack settlements: a settlement was left for later', {
        organizationId: l.organizationId,
        entityId: l.entityId,
        paystackId: s.id,
        ...(error instanceof Skip ? { why: error.message } : errorSummary(error)),
      })
    }
  }
  return problems
}

async function failed(
  deps: PullDeps,
  l: Lineage,
  key: LineageKey | null,
  lease: Lease | null,
  run: PullRun,
  error: unknown,
): Promise<PullRun> {
  const stop = error instanceof Stop ? error : null
  if (!stop) {
    logger.error('paystack settlements: a read failed', {
      organizationId: l.organizationId,
      entityId: l.entityId,
      ...errorSummary(error),
    })
  }
  try {
    if (stop?.outcome === 'key_rejected' && key) await flagRejected(deps.db, l, key)
    if (lease) {
      const words = stop
        ? failureWords(stop.failure)
        : 'Vento Real Estate could not store a settlement.'
      await release(deps.db, l, lease, { ok: false, words })
    }
  } catch (e) {
    logger.error('paystack settlements: could not record a failed read', {
      organizationId: l.organizationId,
      entityId: l.entityId,
      ...errorSummary(e),
    })
  }
  return { ...run, outcome: stop?.outcome ?? 'failed' }
}

/** "2 settlements couldn't be read; they are tried again next run." */
const settlementsSkippedWords = (n: number) =>
  `${n === 1 ? '1 settlement' : `${n} settlements`} couldn't be read; tried again next run.`

/** Why a read stopped, in our words: Paystack's own message is never stored here. */
function failureWords(f: Pick<GatewayFailure, 'kind'>): string {
  switch (f.kind) {
    case 'rejected':
      return "Paystack didn't accept the key."
    case 'limited':
      return 'Paystack asked us to slow down.'
    case 'unavailable':
      return "Paystack didn't answer."
    default:
      return 'Paystack refused to list its settlements.'
  }
}

export type LineageDue = Lineage

/** 06:00 in Lagos (UTC+1, no daylight saving) on `now`'s Lagos day, as an instant. */
export const lagosSixOf = (now: Date) => new Date(`${lagosTodayIso(now)}T05:00:00.000Z`)

/**
 * The lineages to read (rule 2): every Paystack account with a live connection, or one that ended
 * within 60 days, in each mode Paystack can pay (test mode only where live keys are off, as slice
 * 12 rule 4). Those read longest ago first, up to `limit`. With `dueAt` (the hourly job), only
 * those due then: from 06:00 Lagos, each not yet read without an error since today's 06:00, and
 * at any hour one whose backoff has passed. Read settlements now ignores this.
 */
export async function lineagesDue(
  db: DbOrTx,
  o: { liveKeys: boolean; limit: number; organizationId?: string; entityId?: string; dueAt?: Date },
): Promise<LineageDue[]> {
  const mode = o.liveKeys ? sql`and c.mode = 'live'` : sql``
  const org = o.organizationId ? sql`and c.organization_id = ${o.organizationId}` : sql``
  const entity = o.entityId ? sql`and c.entity_id = ${o.entityId}` : sql``
  const due = o.dueAt ? dueRule(o.dueAt) : sql``
  const r = await db.execute<{
    organization_id: string
    entity_id: string
    account_ref: string
    mode: 'test' | 'live'
  }>(sql`
    select l.organization_id, l.entity_id, l.account_ref, l.mode from (
      select distinct c.organization_id, c.entity_id, c.account_ref, c.mode::text as mode
      from paystack_connections c
      where (c.status = 'live' or (c.status in ('replaced', 'disconnected')
          and c.ended_at > now() - make_interval(days => ${SETTLEMENT_ENDED_DAYS})))
        and c.gateway_account_id is not null ${mode} ${org} ${entity}
    ) l
    left join paystack_settlement_pulls p on p.organization_id = l.organization_id
      and p.entity_id = l.entity_id and p.account_ref = l.account_ref
      and p.mode::text = l.mode
    where true ${due}
    order by p.last_tried_at nulls first, l.organization_id, l.entity_id, l.account_ref
    limit ${o.limit}`)
  return r.rows.map((x) => ({
    organizationId: x.organization_id,
    entityId: x.entity_id,
    accountRef: x.account_ref,
    mode: x.mode,
  }))
}

function dueRule(at: Date) {
  const six = lagosSixOf(at)
  const iso = at.toISOString()
  const backedOff = sql`p.next_at is not null and p.next_at <= ${iso}::timestamptz`
  const daily = sql`${at >= six} and (p.next_at is null or p.next_at <= ${iso}::timestamptz)
    and (p.last_ok_at is null or p.last_ok_at < ${six.toISOString()}::timestamptz)`
  return sql`and ((${daily}) or (${backedOff}))`
}
