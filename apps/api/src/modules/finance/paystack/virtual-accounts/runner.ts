import { randomUUID } from 'node:crypto'
import {
  dueDateText,
  keyRefusedFlagMessage,
  PAYSTACK_ACCOUNT_LIMIT_FLAG_MESSAGE,
  refusingFlagMessage,
  VIRTUAL_ACCOUNT_NUMBER_TAKEN_MESSAGE,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { paystackFor } from '@/integrations/paystack/client'
import type {
  DedicatedAccount,
  GatewayFailure,
  PaystackGateway,
  PaystackTransport,
} from '@/integrations/paystack/gateway'
import { paystackCustomerOf } from '@/integrations/paystack/names'
import { errorSummary } from '@/lib/error-summary'
import { isUniqueViolation } from '@/lib/errors'
import { lagosIsoDate } from '@/lib/format'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { availabilityForOrganization } from '@/platform/snapshot'
import { paystackStopped } from '../stops'
import { outcomeOf, REFUSALS_TO_STOP, type RowChange, type RunControl } from './outcome'

// Gives buyers their own Paystack account (plan §5 "runner.ts"; decisions 0064, 0088). The record
// is the queue: `pending` rows are claimed a few at a time with a 2-minute lease in a short
// transaction, Paystack is called with nothing held, and each answer is written in its own short
// transaction only while the lease is still this run's (a result written after another run took
// the row over is dropped). Two calls a buyer, one at a time, at most 5 a second: create the
// customer (its code is stored before the next call), then the account. A try after a timeout or
// unknown answer first lists the customer's accounts and adopts one, so a retry never makes a
// second account. A 401 stops the run and flags the connection; so do 5 identical refusals in a
// row and Paystack's account limit; a 429 or Paystack being down pauses the run (the row backs
// off and the next sweep carries on). Always with the company's live connection.
//
// No lock is held across a call. One run per company at a time, across processes: a run takes
// the connection's lease in `virtual_account_runners` with one conditional upsert and renews it
// at each claim; another run finds it `busy`. A 429 or Paystack being down sets `paused_until`
// there, and every run of the company is `paused` until then. Within a process,
// `startVirtualAccounts` hands back the run already going. The row leases still keep a run
// that lost its company lease from writing over the one that took it.

export type RunnerOptions = {
  transport: PaystackTransport
  /** The clock for leases and back-off (tests move it). */
  now?: () => Date
  /** Waits between calls (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>
  /** Rows claimed at a time (25). */
  batch?: number
  /** Rows a run takes at most (100). */
  maxRows?: number
  /** How long a run may go on, in ms (45 s). */
  budgetMs?: number
}

export type RunOutcome =
  | 'done'
  | 'busy'
  | 'no_connection'
  | 'feature_off'
  /** Vento Real Estate's console has Paystack off for the company (B6): nothing is created. */
  | 'stopped'
  | 'key_rejected'
  | 'refusing'
  | 'paused'
  | 'budget'

export type VirtualAccountRun = {
  outcome: RunOutcome
  assigned: number
  failed: number
  /** Rows put back for later (429, 5xx, timeout). */
  deferred: number
  /** Results not written because another run held the row by then. */
  dropped: number
  /** Rows retired unasked because the buyer's naira sale had ended. */
  retired: number
}

/** A lease outlives any call: 8 s timeouts, two calls, the pacing. */
const LEASE_MS = 2 * 60_000
/** At most 5 calls a second (Paystack publishes no limit, *unverified*). */
const CALL_GAP_MS = 200

type Claimed = {
  id: string
  contact_id: string
  contact_name: string
  email: string | null
  phone: string | null
  paystack_customer_code: string | null
  paystack_customer_id: string | null
  attempts: number
  throttles: number
}

type LiveConnection = {
  id: string
  mode: 'test' | 'live'
  account_ref: string
  dva_bank_slug: string
  company_name: string
  secret_key_ciphertext: Buffer
  secret_key_key_id: string
}

type Scope = { organizationId: string; entityId: string }

const leaseEnd = (now: Date) =>
  sql`${now.toISOString()}::timestamptz + make_interval(secs => ${LEASE_MS / 1000})`

/**
 * The company's lease (one conditional upsert): taken when free and not paused, else who has it.
 * The clock is the run's, as for the row leases.
 */
async function takeCompany(
  db: DbOrTx,
  scope: Scope,
  connectionId: string,
  token: string,
  now: Date,
): Promise<'held' | 'busy' | 'paused'> {
  const at = sql`${now.toISOString()}::timestamptz`
  const taken = await db.execute(sql`
    insert into virtual_account_runners as r (organization_id, entity_id, connection_id,
      runner_token, runner_until)
    values (${scope.organizationId}, ${scope.entityId}, ${connectionId}, ${token}, ${leaseEnd(now)})
    on conflict (organization_id, connection_id) do update
      set runner_token = excluded.runner_token, runner_until = excluded.runner_until,
        updated_at = now()
      where (r.runner_until is null or r.runner_until <= ${at})
        and (r.paused_until is null or r.paused_until <= ${at})
    returning r.id`)
  if ((taken.rowCount ?? 0) > 0) return 'held'
  const r = await db.execute<{ paused: boolean }>(sql`
    select coalesce(paused_until > ${at}, false) as paused from virtual_account_runners
    where organization_id = ${scope.organizationId} and connection_id = ${connectionId}`)
  return r.rows[0]?.paused ? 'paused' : 'busy'
}

/** Renews the company's lease; false when another run took it (this one stops). */
async function renewCompany(
  db: DbOrTx,
  scope: Scope,
  connectionId: string,
  token: string,
  now: Date,
): Promise<boolean> {
  const done = await db.execute(sql`update virtual_account_runners
    set runner_until = ${leaseEnd(now)}, updated_at = now()
    where organization_id = ${scope.organizationId} and connection_id = ${connectionId}
      and runner_token = ${token}`)
  return (done.rowCount ?? 0) > 0
}

/** Every run of the company waits until `until` (a later wait already set stands). */
async function pauseCompany(db: DbOrTx, scope: Scope, connectionId: string, until: Date) {
  await db.execute(sql`update virtual_account_runners
    set paused_until = greatest(coalesce(paused_until, ${until.toISOString()}::timestamptz),
      ${until.toISOString()}::timestamptz), updated_at = now()
    where organization_id = ${scope.organizationId} and connection_id = ${connectionId}`)
}

async function releaseCompany(db: DbOrTx, scope: Scope, connectionId: string, token: string) {
  await db.execute(sql`update virtual_account_runners
    set runner_token = null, runner_until = null, updated_at = now()
    where organization_id = ${scope.organizationId} and connection_id = ${connectionId}
      and runner_token = ${token}`)
}

async function liveConnection(
  db: DbOrTx,
  organizationId: string,
  entityId: string,
): Promise<LiveConnection | null> {
  const result = await db.execute<LiveConnection>(sql`
    select c.id, c.mode::text as mode, c.account_ref, c.dva_bank_slug, e.name as company_name,
      c.secret_key_ciphertext, c.secret_key_key_id
    from paystack_connections c
    join entities e on e.organization_id = c.organization_id and e.id = c.entity_id
    where c.organization_id = ${organizationId} and c.entity_id = ${entityId}
      and c.status = 'live' and c.dva_status = 'available' and c.flag is null
      and c.dva_bank_slug is not null and c.secret_key_ciphertext is not null`)
  return result.rows[0] ?? null
}

/**
 * Up to `n` due rows of the company on the live connection's Paystack account, leased, with the
 * company's lease renewed in the same transaction; null when another run has taken that lease.
 */
async function claim(
  db: DbOrTx,
  scope: Scope & { accountRef: string; connectionId: string },
  token: string,
  n: number,
  now: Date,
): Promise<Claimed[] | null | 'stopped'> {
  return db.transaction(async (tx) => {
    // Checked at every batch too, not only when the run starts: a pause from the console lands
    // within one batch (B6, security review S-M1).
    if (await paystackStopped(tx, scope.organizationId, scope.entityId)) return 'stopped'
    if (!(await renewCompany(tx, scope, scope.connectionId, token, now))) return null
    const at = now.toISOString()
    const result = await tx.execute<Claimed>(sql`
      with due as (
        select va.id from virtual_accounts va
        join paystack_connections made on made.organization_id = va.organization_id
          and made.id = va.connection_id
        where va.organization_id = ${scope.organizationId} and va.entity_id = ${scope.entityId}
          and va.status = 'pending' and va.next_attempt_at <= ${at}::timestamptz
          and (va.lease_until is null or va.lease_until <= ${at}::timestamptz)
          and made.account_ref = ${scope.accountRef}
        order by va.next_attempt_at, va.id
        limit ${n}
        for update of va skip locked)
      update virtual_accounts va set lease_token = ${token},
        lease_until = ${leaseEnd(now)}, updated_at = now()
      from due, contacts c
      where va.id = due.id and c.organization_id = va.organization_id and c.id = va.contact_id
      returning va.id, va.contact_id, c.name as contact_name, c.email, c.phone,
        va.paystack_customer_code, va.paystack_customer_id, va.attempts, va.throttles`)
    return result.rows
  })
}

/** The row as this run holds it: every write is `where lease_token = token` and still pending. */
const held = (organizationId: string, id: string, token: string) =>
  sql`organization_id = ${organizationId} and id = ${id} and lease_token = ${token}
    and status = 'pending'`

/** Renews the row's lease just before a call; false when the row is no longer this run's. */
async function renewRow(
  db: DbOrTx,
  organizationId: string,
  row: Claimed,
  token: string,
  now: Date,
): Promise<boolean> {
  const done = await db.execute(sql`update virtual_accounts set lease_until = ${leaseEnd(now)},
    updated_at = now() where ${held(organizationId, row.id, token)}`)
  return (done.rowCount ?? 0) > 0
}

/** The buyer still has an `offered` or `active` naira sale in the company (plan §2 rule 9). */
async function hasOpenSale(db: DbOrTx, scope: Scope, contactId: string): Promise<boolean> {
  const r = await db.execute<{ open: boolean }>(sql`select exists (select 1 from subscriptions s
    where s.organization_id = ${scope.organizationId} and s.entity_id = ${scope.entityId}
      and s.contact_id = ${contactId} and s.status in ('offered', 'active')
      and s.currency = 'NGN') as open`)
  return r.rows[0]?.open === true
}

/** A row whose buyer no longer has an open naira sale: retired before Paystack is asked. */
async function retireNoSale(
  db: DbOrTx,
  organizationId: string,
  row: Claimed,
  token: string,
): Promise<boolean> {
  const done = await db.execute(sql`update virtual_accounts set status = 'retired',
    retired_at = now(), retired_reason = 'no_open_sale', lease_token = null, lease_until = null,
    updated_at = now() where ${held(organizationId, row.id, token)}`)
  return (done.rowCount ?? 0) > 0
}

async function writeChange(
  db: DbOrTx,
  organizationId: string,
  row: Claimed,
  token: string,
  change: RowChange,
): Promise<boolean> {
  const where = held(organizationId, row.id, token)
  const release = sql`lease_token = null, lease_until = null, updated_at = now()`
  let done: { rowCount: number | null }
  if (change.kind === 'hold') {
    done = await db.execute(sql`update virtual_accounts set ${release} where ${where}`)
  } else if (change.kind === 'retry') {
    done = await db.execute(sql`update virtual_accounts set attempts = ${change.attempts},
      throttles = ${change.throttles},
      next_attempt_at = ${change.nextAttemptAt.toISOString()}::timestamptz, ${release}
      where ${where}`)
  } else {
    done = await db.execute(sql`update virtual_accounts set status = 'failed',
      failure = ${change.failure}, provider_message = ${change.message}, throttles = 0, ${release}
      where ${where}`)
  }
  return (done.rowCount ?? 0) > 0
}

type Write = 'written' | 'dropped' | 'shared'

/** The customer's code, kept before the account call (plan §2 rule 11). */
async function writeCustomer(
  db: DbOrTx,
  organizationId: string,
  row: Claimed,
  token: string,
  customer: { code: string; id: string },
): Promise<Write> {
  try {
    const done = await db.transaction((tx) =>
      tx.execute(sql`update virtual_accounts set paystack_customer_code = ${customer.code},
        paystack_customer_id = ${customer.id}, updated_at = now()
        where ${held(organizationId, row.id, token)}`),
    )
    return (done.rowCount ?? 0) > 0 ? 'written' : 'dropped'
  } catch (error) {
    // Another buyer of the company is already this Paystack customer (a shared email).
    if (isUniqueViolation(error, 'virtual_accounts_customer_unique')) return 'shared'
    throw error
  }
}

/** The buyer's account, active, with its audit (never the number), in one short transaction. */
async function activate(
  db: DbOrTx,
  scope: { organizationId: string; entityId: string },
  live: LiveConnection,
  row: Claimed,
  token: string,
  dva: DedicatedAccount,
): Promise<'written' | 'dropped' | 'unreadable' | 'number_taken'> {
  if (!/^[0-9]{10}$/.test(dva.accountNumber) || !dva.bankName || !dva.accountName) {
    return 'unreadable'
  }
  try {
    return await activateIn(db, scope, live, row, token, dva)
  } catch (error) {
    // Another of the company's buyers already has this number: Paystack's mistake, or an account
    // adopted twice. That buyer fails with fixed words; the company carries on.
    if (isUniqueViolation(error, 'virtual_accounts_number_unique')) return 'number_taken'
    throw error
  }
}

async function activateIn(
  db: DbOrTx,
  scope: { organizationId: string; entityId: string },
  live: LiveConnection,
  row: Claimed,
  token: string,
  dva: DedicatedAccount,
): Promise<'written' | 'dropped'> {
  return db.transaction(async (tx) => {
    const done = await tx.execute(sql`update virtual_accounts set status = 'active',
      paystack_account_id = ${dva.id}, bank_name = ${dva.bankName}, bank_slug = ${dva.bankSlug},
      account_name = ${dva.accountName}, account_number = ${dva.accountNumber},
      assigned_at = now(), failure = null, provider_message = null, throttles = 0,
      lease_token = null, lease_until = null, updated_at = now()
      where ${held(scope.organizationId, row.id, token)}`)
    if ((done.rowCount ?? 0) === 0) return 'dropped'
    await recordAudit(tx, {
      organizationId: scope.organizationId,
      action: 'finance.virtual_account.assigned',
      actor: SYSTEM_ACTOR,
      target: { type: 'contact', id: row.contact_id, label: row.contact_name },
      metadata: {
        entityId: scope.entityId,
        company: live.company_name,
        connectionId: live.id,
        virtualAccountId: row.id,
        bank: dva.bankName,
      },
    })
    return 'written'
  })
}

/**
 * Flags the live connection once (plan §2 rule 12), audited in the same transaction with the
 * words shown (Paystack's, already scrubbed of the key by the transport); cleared by Change keys
 * or Try again.
 */
async function flag(
  db: DbOrTx,
  scope: Scope,
  live: LiveConnection,
  kind: 'key_rejected' | 'refusing',
  message: string,
): Promise<void> {
  const words = message.slice(0, 200)
  await db.transaction(async (tx) => {
    const done = await tx.execute(sql`update paystack_connections set flag = ${kind},
      flag_message = ${words}, flagged_at = now(), updated_at = now()
      where organization_id = ${scope.organizationId} and id = ${live.id} and status = 'live'
        and flag is null`)
    if ((done.rowCount ?? 0) === 0) return
    await recordAudit(tx, {
      organizationId: scope.organizationId,
      action: 'finance.paystack.flagged',
      actor: SYSTEM_ACTOR,
      target: { type: 'entity', id: scope.entityId, label: live.company_name },
      metadata: { entityId: scope.entityId, connectionId: live.id, flag: kind, message: words },
    })
  })
}

type Step =
  | { kind: 'assigned' }
  | { kind: 'failed' }
  | { kind: 'deferred' }
  | { kind: 'dropped' }
  | { kind: 'held' }
  /** The buyer's sale ended before Paystack was asked. */
  | { kind: 'retired' }

/** Calls Paystack for one buyer and writes what happened; answers the run's next move too. */
async function assignOne(
  db: DbOrTx,
  scope: Scope,
  live: LiveConnection,
  gateway: PaystackGateway,
  row: Claimed,
  token: string,
  call: <T>(run: () => Promise<T>) => Promise<T>,
  now: () => Date,
): Promise<{ step: Step; control: RunControl }> {
  const go = { kind: 'continue' as const, refusal: null }
  const local = { kind: 'local' as const }
  const dropped = { step: { kind: 'dropped' as const }, control: local }
  const fail = async (f: GatewayFailure, at: 'customer' | 'account') => {
    const { change, control } = outcomeOf(f, row, at, now())
    const written = await writeChange(db, scope.organizationId, row, token, change)
    const step: Step = !written
      ? { kind: 'dropped' }
      : change.kind === 'failed'
        ? { kind: 'failed' }
        : change.kind === 'retry'
          ? { kind: 'deferred' }
          : { kind: 'held' }
    return { step, control }
  }
  /** A failure Vento Real Estate settles itself: `control` says whether Paystack answered. */
  const failWith = async (
    failure: RowChange & { kind: 'failed' },
    control: RunControl = local,
  ): Promise<{ step: Step; control: RunControl }> => {
    const written = await writeChange(db, scope.organizationId, row, token, failure)
    return { step: written ? { kind: 'failed' } : { kind: 'dropped' }, control }
  }

  // A sale cancelled since the row was queued: no account, and none of Paystack's 1,000 used.
  if (!(await hasOpenSale(db, scope, row.contact_id))) {
    const retired = await retireNoSale(db, scope.organizationId, row, token)
    return { step: { kind: retired ? 'retired' : 'dropped' }, control: local }
  }
  const payload = paystackCustomerOf({
    id: row.contact_id,
    name: row.contact_name,
    email: row.email,
    phone: row.phone,
  })
  if (!payload.ok) return failWith({ kind: 'failed', failure: payload.failure, message: null })

  // A try after an unknown answer: Paystack may have made the customer or the account already.
  const resumed = row.attempts > 0 || row.throttles > 0 || row.paystack_customer_code !== null
  let customer: { code: string; id: string | null } | null = row.paystack_customer_code
    ? { code: row.paystack_customer_code, id: row.paystack_customer_id }
    : null
  if (!customer) {
    const made = await call(() => gateway.createCustomer(payload.customer))
    if (!made.ok) return fail(made, 'customer')
    const kept = await writeCustomer(db, scope.organizationId, row, token, made.data)
    if (kept === 'dropped') return dropped
    if (kept === 'shared') {
      return failWith({ kind: 'failed', failure: 'shared_customer', message: null })
    }
    customer = { code: made.data.code, id: made.data.id }
  }
  const code = customer.code
  let customerId = customer.id

  /**
   * The customer's active account, if Paystack already made one. The list is asked by Paystack's
   * customer id (`?customer=` takes the id, not the code), and only an account naming this
   * customer's code is adopted: an account Paystack lists without its customer, or for another,
   * is never taken (plan §2 rule 11).
   */
  const adopt = async (): Promise<DedicatedAccount | GatewayFailure | null> => {
    if (!customerId) {
      const fetched = await call(() => gateway.fetchCustomer(code))
      if (!fetched.ok) return fetched
      customerId = fetched.data.id
    }
    const id = customerId
    const listed = await call(() => gateway.listDedicatedAccounts({ customer: id }))
    if (!listed.ok) return listed
    return listed.data.find((a) => a.active && a.customerCode === code) ?? null
  }
  let account: DedicatedAccount | null = null
  if (resumed) {
    const found = await adopt()
    if (found && 'ok' in found) return fail(found, 'account')
    account = found
  }
  if (!account) {
    // The account call is the one that can't be repeated safely: only while the row is still
    // this run's, with a fresh lease to cover it.
    if (!(await renewRow(db, scope.organizationId, row, token, now()))) return dropped
    // The last moment before the one call that makes something new at Paystack (S-M1). The row
    // stays pending with its customer code, and is finished once Paystack is turned back on.
    if (await paystackStopped(db, scope.organizationId, scope.entityId)) {
      return { step: { kind: 'held' }, control: { kind: 'stopped' } }
    }
    const made = await call(() =>
      gateway.createDedicatedAccount({ customer: code, preferredBank: live.dva_bank_slug }),
    )
    if (!made.ok) {
      // "Customer already has an account" (made outside Vento, or a lost answer): adopt it.
      if (made.kind === 'refused') {
        const found = await adopt()
        if (found && !('ok' in found)) account = found
      }
      if (!account) return fail(made, 'account')
    } else account = made.data
  }
  const written = await activate(db, scope, live, row, token, account)
  if (written === 'unreadable' || written === 'number_taken') {
    return failWith(
      {
        kind: 'failed',
        failure: 'provider_refused',
        message:
          written === 'unreadable'
            ? "Paystack answered with an account number Vento Real Estate can't read."
            : VIRTUAL_ACCOUNT_NUMBER_TAKEN_MESSAGE,
      },
      go,
    )
  }
  return { step: { kind: written === 'written' ? 'assigned' : 'dropped' }, control: go }
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * One run for one company: claims due rows 25 at a time until none is left, 100 rows or 45 s,
 * or Paystack stops it. Throws only on a database failure (the leases lapse; the next sweep
 * carries on).
 */
export async function runVirtualAccounts(
  db: DbOrTx,
  organizationId: string,
  entityId: string,
  o: RunnerOptions,
): Promise<VirtualAccountRun> {
  const now = o.now ?? (() => new Date())
  const sleep = o.sleep ?? realSleep
  const size = Math.max(1, o.batch ?? 25)
  const maxRows = o.maxRows ?? 100
  const budgetMs = o.budgetMs ?? 45_000
  const run: VirtualAccountRun = {
    outcome: 'done',
    assigned: 0,
    failed: 0,
    deferred: 0,
    dropped: 0,
    retired: 0,
  }
  if (!(await availabilityForOrganization(db, organizationId, now())).has('finance.paystack')) {
    return { ...run, outcome: 'feature_off' }
  }
  // Rows stay pending and are picked up once the company is started again (no back-off, no flag).
  if (await paystackStopped(db, organizationId, entityId)) return { ...run, outcome: 'stopped' }
  const live = await liveConnection(db, organizationId, entityId)
  if (!live) return { ...run, outcome: 'no_connection' }
  const gateway = await paystackFor(
    db,
    {
      organizationId,
      id: live.id,
      secretKey: { ciphertext: live.secret_key_ciphertext, keyId: live.secret_key_key_id },
    },
    { transport: o.transport },
  )
  const scope = { organizationId, entityId, accountRef: live.account_ref, connectionId: live.id }
  const token = randomUUID()
  const company = await takeCompany(db, scope, live.id, token, now())
  if (company !== 'held') return { ...run, outcome: company }
  const began = Date.now()
  let lastCall = 0
  const call = async <T>(fn: () => Promise<T>): Promise<T> => {
    const wait = lastCall + CALL_GAP_MS - Date.now()
    if (lastCall > 0 && wait > 0) await sleep(wait)
    lastCall = Date.now()
    return fn()
  }
  let taken = 0
  let streak = null as { message: string; n: number } | null
  try {
    for (;;) {
      if (taken >= maxRows) return { ...run, outcome: 'budget' }
      const rows = await claim(db, scope, token, Math.min(size, maxRows - taken), now())
      // Another run took the company's lease (this one's lapsed): it carries on from here.
      if (rows === null) return { ...run, outcome: 'busy' }
      if (rows === 'stopped') return { ...run, outcome: 'stopped' }
      if (rows.length === 0) return run
      taken += rows.length
      for (const row of rows) {
        if (Date.now() - began >= budgetMs) return { ...run, outcome: 'budget' }
        const { step, control } = await assignOne(db, scope, live, gateway, row, token, call, now)
        if (step.kind === 'assigned') run.assigned++
        else if (step.kind === 'failed') run.failed++
        else if (step.kind === 'deferred') run.deferred++
        else if (step.kind === 'dropped') run.dropped++
        else if (step.kind === 'retired') run.retired++
        if (control.kind === 'key_rejected') {
          await flag(
            db,
            scope,
            live,
            'key_rejected',
            keyRefusedFlagMessage(dueDateText(lagosIsoDate(now()))),
          )
          return { ...run, outcome: 'key_rejected' }
        }
        if (control.kind === 'account_limit') {
          await flag(db, scope, live, 'refusing', PAYSTACK_ACCOUNT_LIMIT_FLAG_MESSAGE)
          return { ...run, outcome: 'refusing' }
        }
        if (control.kind === 'pause') {
          await pauseCompany(db, scope, live.id, control.until)
          return { ...run, outcome: 'paused' }
        }
        if (control.kind === 'stopped') return { ...run, outcome: 'stopped' }
        if (control.kind === 'local') continue
        if (control.refusal === null) streak = null
        else {
          streak =
            streak?.message === control.refusal
              ? { message: control.refusal, n: streak.n + 1 }
              : { message: control.refusal, n: 1 }
          if (streak.n >= REFUSALS_TO_STOP) {
            await flag(db, scope, live, 'refusing', refusingFlagMessage(streak.message))
            return { ...run, outcome: 'refusing' }
          }
        }
      }
    }
  } finally {
    // Rows claimed but not reached go back at once, not after their lease; so does the company.
    await db.execute(sql`update virtual_accounts set lease_token = null, lease_until = null,
      updated_at = now()
      where organization_id = ${organizationId} and entity_id = ${entityId}
        and lease_token = ${token}`)
    await releaseCompany(db, scope, live.id, token)
  }
}

/** The runs this process has going, by company: one each. */
const running = new Map<string, Promise<VirtualAccountRun | null>>()

const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve))

/**
 * Starts a company's run in this process on the next turn of the event loop and never rejects
 * (0064: best-effort; `finance paystack-sweep` picks up what a crash or deploy cuts off). For
 * Connect's `afterCommit` and **Try again**. Pass the pool, never a request's transaction. A
 * company with a run already going gets that run back.
 */
export function startVirtualAccounts(
  db: DbOrTx,
  organizationId: string,
  entityId: string,
  o: RunnerOptions,
): Promise<VirtualAccountRun | null> {
  const key = `${organizationId}:${entityId}`
  const current = running.get(key)
  if (current) return current
  const run = yieldToLoop()
    .then(() => runVirtualAccounts(db, organizationId, entityId, o))
    .catch((error: unknown) => {
      logger.error('Virtual accounts failed to run', {
        organizationId,
        entityId,
        ...errorSummary(error),
      })
      return null
    })
    .finally(() => running.delete(key))
  running.set(key, run)
  return run
}
