import { addDays } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { errorSummary } from '@/lib/error-summary'
import { pgErrorCode } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { companyLockKey } from '../books'
import { post } from '../post'
import { type Candidate, type CandidateScope, countCandidates, nextCandidates } from './candidates'
import { recordStop, SYSTEM_ACTOR, stopFor } from './stop'

// The catch-up (Finance slice 3 plan §6, decisions 0057 and 0064): after the books start, posts
// every record dated after the start that has no link yet, in date order, as "System".
//   0. Before any lock: the candidates, up to 5,000 at a time, in posting order (candidates.ts),
//      and (for a company started without one) the count for `catch_up_total`. Reading them under
//      the company lock held live postings behind a scan of the company's records; a key gone
//      stale meanwhile (a live reversal posted its original) is `already`, and isn't counted.
// Then a loop of short transactions, each one batch of the next keys:
//   1. `pg_try_advisory_xact_lock(runner key)`: another runner is mid-batch for this company, so
//      this one returns `busy` (it would only post what that one posts).
//   2. The company's posting lock, exclusive (slice 2 lock order: company lock → … →
//      books_settings): waits for live postings in flight and holds new ones before they lock
//      anything, so a live posting waits at most one batch.
//   3. `books_settings FOR UPDATE`; still started, not finished.
//   4. `post` each (re-taking the shared lock under the exclusive one is a no-op), until 100 keys
//      or 500 ms from the transaction's start, lock wait included; then progress forward (0093's
//      guard: done and total never drop) and commit.
// The list used up: read again from `catch_up_through`; nothing left, a last look under the lock,
// then `catch_up_finished_at` and `finance.books.caught_up`. Idempotent by the posting key: a
// crash or deploy mid-batch rolls the batch back and its keys are still candidates, and a run
// after the finish posts nothing.
//
// A record it can't post (owner Q4): the batch rolls back, the same keys are tried one per
// transaction (so everything before the bad one commits and a refusal at commit is pinned to its
// key), and the bad one's stop is stored and audited in its own transaction. The run stops; the
// next `finance catch-up` or **Try again** carries on. A failure that says nothing about the
// record (a deadlock, a serialization failure, a lock or statement timeout) is retried in a fresh
// transaction a few times first, and only a repeat becomes a stop; a lost connection ends the run
// with no stop at all (the next run carries on). The feature flag is not read: once a company's
// books have started, posting carries on (slice 2 Q3).

export type CatchUpOptions = {
  /** Keys per batch (100). */
  batch?: number
  /** How long one batch may take from its start, lock wait included, in ms (500). */
  budgetMs?: number
}

export type CatchUpOutcome = 'finished' | 'stopped' | 'busy' | 'not_started'
export type CatchUpRun = { outcome: CatchUpOutcome; posted: number; batches: number }

type Progress = {
  company_name: string
  ledger_start_on: string | null
  locked_through: string | null
  started: boolean
  total: number | null
  done: number
  through: string | null
  finished: boolean
}

type Batch =
  | { kind: 'busy' | 'not_started' | 'finished' | 'more' }
  | { kind: 'posted'; posted: number; used: number }

/** Keys read per list (plan §12: tens of thousands at most); the list is read again when used up. */
const LIST = 5_000
/** Fresh tries for a failure that says nothing about the record, before it becomes a stop. */
const RETRIES = 3
/** SQLSTATEs that mean "try again": deadlock, serialization, lock not available, timeout. */
const TRANSIENT = new Set(['40P01', '40001', '55P03', '57014'])
/** Outcomes that are this run's work; `already` means someone else posted it meanwhile. */
const COUNTED = new Set(['posted', 'empty', 'covered'])

/** One runner per company at a time; separate from the company lock, which live postings share. */
export function runnerLockKey(organizationId: string, entityId: string): SQL {
  return sql`hashtextextended('ledger-catch-up:' || ${organizationId}::uuid::text || ':' || ${entityId}::uuid::text, 0)`
}

/** A key that threw while posting, so the runner knows which record to stop on. */
class KeyFailed extends Error {
  constructor(
    readonly key: Candidate,
    readonly failure: unknown,
  ) {
    super('catch-up key failed')
  }
}

async function readProgress(
  tx: DbOrTx,
  scope: { organizationId: string; entityId: string },
  lock: boolean,
) {
  const result = await tx.execute<Progress>(sql`
    select e.name as company_name, b.ledger_start_on::text, b.locked_through::text,
      b.started_at is not null as started, b.catch_up_total as total, b.catch_up_done as done,
      b.catch_up_through::text as through, b.catch_up_finished_at is not null as finished
    from books_settings b
    join entities e on e.organization_id = b.organization_id and e.id = b.entity_id
    where b.organization_id = ${scope.organizationId} and b.entity_id = ${scope.entityId}
    ${lock ? sql`for update of b` : sql``}
  `)
  return result.rows[0] ?? null
}

const scopeOf = (company: { organizationId: string; entityId: string }, p: Progress) =>
  p.ledger_start_on
    ? { ...company, startOn: p.ledger_start_on, lockedThrough: p.locked_through }
    : null

/**
 * Moves progress on by `posted` keys, through `through`; clears a stop the run got past. A company
 * started without a count (the test factory, or a row from before PR 3) takes `firstTotal`, counted
 * before the run posted anything; the total is never below what has been done.
 */
async function advance(
  tx: DbOrTx,
  scope: CandidateScope,
  posted: number,
  through: string,
  firstTotal: number,
) {
  await tx.execute(sql`update books_settings
    set catch_up_started_at = coalesce(catch_up_started_at, now()),
      catch_up_total = greatest(coalesce(catch_up_total, ${firstTotal}::int),
        catch_up_done + ${posted}::int),
      catch_up_done = catch_up_done + ${posted}::int,
      catch_up_through = greatest(coalesce(catch_up_through, ${through}::date), ${through}::date),
      catch_up_stopped_at = null, catch_up_stop = null, updated_at = now()
    where organization_id = ${scope.organizationId} and entity_id = ${scope.entityId}`)
}

/**
 * Nothing left. `done` meets the total: a live reversal that posted its original early (post.ts)
 * took that key off the list without the catch-up counting it.
 */
async function finish(tx: DbOrTx, scope: CandidateScope, p: Progress) {
  const total = Math.max(p.total ?? p.done, p.done)
  await tx.execute(sql`update books_settings
    set catch_up_started_at = coalesce(catch_up_started_at, now()),
      catch_up_total = ${total}::int, catch_up_done = ${total}::int,
      catch_up_finished_at = now(), catch_up_stopped_at = null, catch_up_stop = null,
      updated_at = now()
    where organization_id = ${scope.organizationId} and entity_id = ${scope.entityId}`)
  await recordAudit(tx, {
    organizationId: scope.organizationId,
    action: 'finance.books.caught_up',
    actor: SYSTEM_ACTOR,
    target: { type: 'entity', id: scope.entityId, label: p.company_name },
    metadata: { total, through: p.through },
  })
}

async function batch(
  db: DbOrTx,
  company: { organizationId: string; entityId: string },
  keys: readonly Candidate[],
  options: { budgetMs: number; firstTotal: number },
  tried: Candidate[],
): Promise<Batch> {
  const began = Date.now()
  return db.transaction(async (tx) => {
    const runner = await tx.execute<{ ok: boolean }>(
      sql`select pg_try_advisory_xact_lock(${runnerLockKey(company.organizationId, company.entityId)}) as ok`,
    )
    if (!runner.rows[0]?.ok) return { kind: 'busy' }
    await tx.execute(
      sql`select pg_advisory_xact_lock(${companyLockKey(company.organizationId, company.entityId)})`,
    )
    const p = await readProgress(tx, company, true)
    const scope = p?.started ? scopeOf(company, p) : null
    if (!p || !scope) return { kind: 'not_started' }
    if (p.finished) return { kind: 'finished' }
    if (keys.length === 0) {
      // The list came back empty without the lock: look once more with it before finishing.
      if ((await nextCandidates(tx, scope, null, 1)).length > 0) return { kind: 'more' }
      await finish(tx, scope, p)
      return { kind: 'finished' }
    }
    let posted = 0
    let used = 0
    let through = p.through ?? addDays(scope.startOn, 1)
    for (const key of keys) {
      tried.push(key)
      let outcome: string
      try {
        outcome = (await post(tx, { organizationId: company.organizationId, ...SYSTEM_ACTOR }, key))
          .outcome
      } catch (failure) {
        throw new KeyFailed(key, failure)
      }
      used++
      if (COUNTED.has(outcome)) {
        posted++
        if (key.entryDate > through) through = key.entryDate
      }
      if (Date.now() - began >= options.budgetMs) break
    }
    if (posted > 0) await advance(tx, scope, posted, through, options.firstTotal)
    return { kind: 'posted', posted, used }
  })
}

const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve))

/** The next list of keys, read without any lock: from `catch_up_through`, else behind it. */
async function list(db: DbOrTx, company: { organizationId: string; entityId: string }) {
  const p = await readProgress(db, company, false)
  const scope = p?.started && !p.finished ? scopeOf(company, p) : null
  if (!p || !scope) return { keys: [] as Candidate[], p, scope }
  const from = p.through ?? addDays(scope.startOn, 1)
  const keys = await nextCandidates(db, scope, from, LIST)
  // Behind the bound: a key that slipped past (heals it).
  return { keys: keys.length ? keys : await nextCandidates(db, scope, null, LIST), p, scope }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Runs one company's catch-up until it finishes, stops on a record, or finds another runner
 * mid-batch. Throws when the connection is lost, or when a temporary failure repeats before any
 * record was tried; the next run carries on.
 */
export async function runCatchUp(
  db: DbOrTx,
  organizationId: string,
  entityId: string,
  options: CatchUpOptions = {},
): Promise<CatchUpRun> {
  const size = Math.max(1, options.batch ?? 100)
  const budgetMs = options.budgetMs ?? 500
  const company = { organizationId, entityId }
  let posted = 0
  let batches = 0
  let { keys, p, scope } = await list(db, company)
  // Counted before anything posts, so the total isn't short by what this run posts first.
  const firstTotal =
    p && scope && p.total === null ? p.done + (await countCandidates(db, scope)) : (p?.total ?? 0)
  let at = 0
  // After a batch fails, its keys are tried one per transaction to find the record.
  let singles = 0
  let retries = 0
  let reread = false
  for (;;) {
    if (reread) {
      ;({ keys } = await list(db, company))
      at = 0
      reread = false
    }
    const next = keys.slice(at, at + (singles > 0 ? 1 : size))
    const tried: Candidate[] = []
    let result: Batch
    try {
      result = await batch(db, company, next, { budgetMs, firstTotal }, tried)
    } catch (error) {
      const failed = error instanceof KeyFailed ? error : null
      const cause = failed?.failure ?? error
      const code = pgErrorCode(cause)
      if (code?.startsWith('08')) throw cause
      if (tried.length > 1) {
        singles = tried.length
        continue
      }
      if (code && TRANSIENT.has(code) && retries < RETRIES) {
        retries++
        singles = Math.max(singles, 1)
        await pause(50 * retries)
        continue
      }
      // One key tried: that's the record, whether it threw or its commit was refused.
      const key = failed?.key ?? tried[0]
      if (!key) throw cause
      await recordStop(db, company, await stopFor(db, company, key, cause), cause)
      return { outcome: 'stopped', posted, batches }
    }
    retries = 0
    batches++
    if (result.kind === 'more') {
      reread = true
      continue
    }
    if (result.kind !== 'posted') return { outcome: result.kind, posted, batches }
    posted += result.posted
    at += result.used
    if (singles > 0) singles--
    if (at >= keys.length) reread = true
    await yieldToLoop()
  }
}

/** The runs this process has going, by company: one each (plan §10 "PR 3 obligations"). */
const running = new Map<string, Promise<CatchUpRun | null>>()

/**
 * Starts a company's catch-up in this process on the next turn of the event loop and never
 * rejects (0064: best-effort; `finance catch-up` finishes what a crash or deploy cuts off). For
 * an approval's `afterCommit` and **Try again**; awaiting it waits for the whole run. Pass the
 * pool, never a request's transaction (it ends with the response). A company with a run already
 * going in this process gets that run back, so repeated presses don't queue runners that would
 * each wake only to find the runner lock busy.
 */
export function startCatchUp(
  db: DbOrTx,
  organizationId: string,
  entityId: string,
  options?: CatchUpOptions,
): Promise<CatchUpRun | null> {
  const key = `${organizationId}:${entityId}`
  const current = running.get(key)
  if (current) return current
  const run = yieldToLoop()
    .then(() => runCatchUp(db, organizationId, entityId, options))
    .catch((error: unknown) => {
      logger.error('Catch-up failed to run', { organizationId, entityId, ...errorSummary(error) })
      return null
    })
    .finally(() => running.delete(key))
  running.set(key, run)
  return run
}
