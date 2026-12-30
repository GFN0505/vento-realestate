import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { errorSummary } from '@/lib/error-summary'
import { logger } from '@/lib/logger'
import { CHECK_SCHEDULE_MINUTES } from './checkout'
import { deliverAll, type EventDeps } from './events'
import { type Settled, settleReference } from './settle'

// The checkout sweep (Finance slice 12 plan §2 rule 13, §5 "Sweep" step 3; decision 0090): every
// open checkout is checked with Paystack 2, 10 and 60 minutes after it started and at 24 hours,
// then expired. The record is the queue (0064): a claim adds a check and sets the next one BEFORE
// Paystack is asked, in its own short transaction (FOR UPDATE SKIP LOCKED, holding only the
// checkout), so a crash leaves it due later and two sweeps never take one. The money settles
// through `settleReference`, which marks the checkout paid; a payment Paystack confirms after
// expiry still settles by the webhook (the transaction decides).
//
// Departure (decision 0091, owner-approved): this runs for every organization whatever
// `finance.paystack` says. The flag gates only *starting* a checkout (the pay page); a checkout
// already started is always checked, so turning the flag off never leaves a payment unchecked.

/** A checkout's checks are capped by the table (0126: attempts ≤ 10). */
export const MAX_CHECKS = 10
/** Paystack's words that mean "not paid (yet)": waited on until the last check, then expired. */
const NOT_PAID = new Set(['abandoned', 'failed'])

type Claimed = {
  id: string
  organization_id: string
  entity_id: string
  account_ref: string
  mode: 'test' | 'live'
  reference: string
  attempts: number
  expires_at: string
}

const SCHEDULE = sql.raw(`array[${CHECK_SCHEDULE_MINUTES.join(', ')}]::int[]`)

/** Up to `n` open checkouts due a check, across organizations, each with its next check set. */
async function claimDue(db: DbOrTx, n: number): Promise<Claimed[]> {
  const r = await db.execute<Claimed>(sql`
    update paystack_checkouts k set attempts = k.attempts + 1,
      -- Past the schedule (array index out of range is NULL) the next try is an hour away.
      -- greatest() ignores NULL, so the fallback can't sit inside it.
      next_check_at = case
        when (${SCHEDULE})[k.attempts + 2] is null then now() + interval '1 hour'
        else greatest(now() + interval '1 minute',
          k.created_at + make_interval(mins => (${SCHEDULE})[k.attempts + 2]))
        end,
      updated_at = now()
    where k.id in (select id from paystack_checkouts
      where status = 'open' and next_check_at <= now() and attempts < ${MAX_CHECKS}
      order by next_check_at, id
      limit ${n}
      for update skip locked)
    returning k.id, k.organization_id, k.entity_id, k.account_ref, k.mode::text as mode,
      k.reference, k.attempts, k.expires_at::text as expires_at`)
  return r.rows
}

async function expire(db: DbOrTx, organizationId: string, id: string): Promise<void> {
  await db.execute(sql`update paystack_checkouts set status = 'expired', next_check_at = null,
      updated_at = now()
    where organization_id = ${organizationId} and id = ${id} and status = 'open'`)
}

/** Checks that ran out while Paystack couldn't answer: expired without another call. */
async function expireSpent(db: DbOrTx): Promise<number> {
  const r = await db.execute(sql`update paystack_checkouts set status = 'expired',
      next_check_at = null, updated_at = now()
    where status = 'open' and attempts >= ${MAX_CHECKS} and next_check_at <= now()`)
  return r.rowCount ?? 0
}

export type CheckoutRun = {
  checked: number
  paid: number
  expired: number
  waiting: number
  failed: number
}

type Outcome = 'paid' | 'expired' | 'waiting' | 'failed'

async function checkOne(deps: EventDeps, k: Claimed): Promise<Outcome> {
  // The last scheduled check, or the deadline passed: what Paystack says now is final.
  const last = k.attempts >= CHECK_SCHEDULE_MINUTES.length || Date.parse(k.expires_at) <= Date.now()
  let s: Settled
  try {
    s = await settleReference(deps, {
      organizationId: k.organization_id,
      entityId: k.entity_id,
      accountRef: k.account_ref,
      mode: k.mode,
      reference: k.reference,
    })
  } catch (error) {
    logger.error('Paystack checkout failed to settle', {
      organizationId: k.organization_id,
      checkoutId: k.id,
      ...errorSummary(error),
    })
    return 'failed'
  }
  if (s.kind === 'receipted' || s.kind === 'queued') {
    if (s.kind === 'receipted' && s.fresh) await deliverAll(deps, k.organization_id, s.receiptIds)
    return 'paid'
  }
  const notPaid =
    (s.kind === 'ignored' && NOT_PAID.has(s.why)) ||
    (s.kind === 'retry' && s.failure.kind === 'not_found')
  if (s.kind === 'ignored' && !notPaid) {
    // Reversed, another mode, a test payment in production: never money here.
    await expire(deps.db, k.organization_id, k.id)
    return 'expired'
  }
  if (notPaid && last) {
    await expire(deps.db, k.organization_id, k.id)
    return 'expired'
  }
  // Not paid yet, or Paystack didn't answer: the claim already set the next check.
  return s.kind === 'retry' && !notPaid ? 'failed' : 'waiting'
}

/** The sweep's pass over due checkouts: oldest due first, until `limit` or `budgetMs`. */
export async function checkDueCheckouts(
  deps: EventDeps,
  options: { limit?: number; budgetMs?: number } = {},
): Promise<CheckoutRun> {
  const limit = options.limit ?? 100
  const budgetMs = options.budgetMs ?? 20_000
  const started = Date.now()
  const run: CheckoutRun = { checked: 0, paid: 0, expired: 0, waiting: 0, failed: 0 }
  run.expired += await expireSpent(deps.db)
  while (run.checked < limit && Date.now() - started < budgetMs) {
    const batch = await claimDue(deps.db, Math.min(10, limit - run.checked))
    if (batch.length === 0) break
    run.checked += batch.length
    for (const k of batch) run[await checkOne(deps, k)]++
  }
  return run
}
