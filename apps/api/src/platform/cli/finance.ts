import { errorSummary } from '@/lib/error-summary'
import { logger } from '@/lib/logger'
import { paystackDepsOf } from '@/modules/finance/paystack/connections'
import { cancelUnsent } from '@/modules/finance/paystack/discard'
import { checkDueCheckouts } from '@/modules/finance/paystack/money/checkout-sweep'
import { deliverMissed } from '@/modules/finance/paystack/money/delivery-sweep'
import { processDueEvents } from '@/modules/finance/paystack/money/events'
import {
  lineagesDue,
  type PullOutcome,
  readSettlements,
} from '@/modules/finance/paystack/settlements/pull'
import {
  companiesDue,
  organizationsWithLiveConnections,
  seedNeeded,
} from '@/modules/finance/paystack/virtual-accounts/needed'
import {
  type RunOutcome,
  runVirtualAccounts,
} from '@/modules/finance/paystack/virtual-accounts/runner'
import { drainAll } from '@/modules/finance/taxes/credit-note-send'
import { type CatchUpRun, runCatchUp, unfinishedCatchUps } from '@/modules/ledger/seam'
import { availabilityForOrganization } from '@/platform/snapshot'
import { PlatformError } from '../platform-error'
import { requireSuperAdmin } from '../super-admins'
import type { CommandDeps, Parsed } from './context'

export const FINANCE_HELP = `Usage: pnpm finance <command>
  catch-up    every 15 minutes from cron (VENTO_CRON=1): carries on the catch-up of every
              company whose books started and whose records since the start aren't all
              posted yet, one company at a time, stopped ones included (a fix is picked up
              by the next run). Posts each record once, in date order; safe to run again.
              Prints counts only. By hand it needs --by <super-admin email>.
  credit-notes-send
              every 5 minutes from cron (VENTO_CRON=1): emails the WHT credit notes queued
              or due for a retry, one email per vendor with their notes attached, for
              organizations that have Taxes now (the others stay queued). A note is held by
              one run, so two runs never send it twice. Prints counts only. By hand it needs
              --by <super-admin email>.
  paystack-sweep
              every minute from cron (VENTO_CRON=1): cancels Paystack connections tested
              but never sent within 24 hours (their keys wiped), works out which buyers
              with open naira sales need their own virtual account in companies whose
              connection is live, and gives them one, up to 100 a company a run. One run
              a company at a time, across servers: a company another run holds is counted
              as running elsewhere and skipped. When Paystack asks us to slow down or is
              down, the company waits (up to 10 minutes) before the next run tries it.
              Before that it checks stored Paystack payments with Paystack (every
              organization, up to 100 a run within 30 seconds, oldest first) and turns
              them into receipts or Unmatched money in, then emails Paystack receipts a
              crash left unsent (the last 24 hours), then checks card checkouts from payment
              links (2, 10 and 60 minutes and 24 hours after they started, then expires
              them; every organization, whatever the feature says). Safe to run again. Prints counts only. By hand it needs
              --by <super-admin email>.
  paystack-settlements
              hourly from cron (VENTO_CRON=1): from 06:00 Lagos reads each Paystack
              account's successful settlements once a day (every organization, whatever the
              feature says), from 7 days before the last one stored; an account Paystack
              refused or was down for is read again once its wait (1, 2, 4 … 60 minutes)
              has passed. Runs until 5 minutes are up; the next run carries on. A payment
              Vento Real Estate hadn't heard of is checked with Paystack first; each
              settlement is then stored, checked against its payments and posted at what
              Paystack paid. One that doesn't add up is flagged, never plugged. Nothing is
              lost if a run fails. Safe to run again. Prints counts only.
              By hand it needs --by <super-admin email>.`

type Tally = Record<CatchUpRun['outcome'] | 'failed', number> & { posted: number }

/**
 * Every unfinished catch-up, one company at a time (Finance slice 3 plan §6, decision 0064). A
 * company that fails to run at all is counted and the rest carry on; counts only, never a name.
 */
async function runCatchUps(deps: CommandDeps, parsed: Parsed): Promise<void> {
  if (!deps.scheduled) await requireSuperAdmin(deps.db, parsed.by, deps.operator)
  const companies = await unfinishedCatchUps(deps.db)
  const tally: Tally = { finished: 0, stopped: 0, busy: 0, not_started: 0, failed: 0, posted: 0 }
  for (const c of companies) {
    try {
      const run = await runCatchUp(deps.db, c.organizationId, c.entityId)
      tally[run.outcome]++
      tally.posted += run.posted
    } catch (error) {
      // The database refused before any record was tried; the next run tries again.
      logger.error('finance catch-up: a company failed to run', { ...c, ...errorSummary(error) })
      tally.failed++
    }
  }
  deps.io.print(
    `Companies: ${companies.length}. Finished: ${tally.finished}. Stopped on a record: ${tally.stopped}. Running elsewhere: ${tally.busy}. Failed to run: ${tally.failed}. Records posted: ${tally.posted}.`,
  )
}

/** Every organization's due credit notes (Finance slice 10 plan §5, decision 0064). */
async function sendCreditNotes(deps: CommandDeps, parsed: Parsed): Promise<void> {
  if (!deps.scheduled) await requireSuperAdmin(deps.db, parsed.by, deps.operator)
  if (!deps.storage) throw new PlatformError('File storage is not configured for this command.')
  const run = await drainAll({ db: deps.db, storage: deps.storage, mailer: deps.mailer })
  deps.io.print(
    `Organizations: ${run.organizations}. Credit notes sent: ${run.sent} in ${run.emails} emails. Failed: ${run.failed}. No email address: ${run.noEmail}. Organizations without Taxes: ${run.skippedOrganizations}.`,
  )
}

type SweepTally = Record<RunOutcome | 'failed', number> & {
  assigned: number
  failedAccounts: number
  deferred: number
}

/**
 * `finance paystack-sweep` (Finance slice 11 plan §5 "Sweep"; decisions 0064, 0088): the unsent
 * connections first, then per organization with a live connection and `finance.paystack` its
 * buyers who need an account, then each company's run. An organization or company that fails is
 * counted and the rest carry on. Slice 12 adds the stored events. Counts only, never a name.
 */
async function paystackSweep(deps: CommandDeps, parsed: Parsed): Promise<void> {
  if (!deps.scheduled) await requireSuperAdmin(deps.db, parsed.by, deps.operator)
  const transport = deps.paystack
  if (!transport) throw new PlatformError('Paystack is not configured for this command.')
  const cancelled = await cancelUnsent(deps.db, deps.now())
  // Finance slice 12: stored events first (never gated: money that arrived is kept), then any
  // Paystack receipt a crash left without its PDF and email. Storage is needed for the PDFs.
  const storage = deps.storage
  if (!storage) throw new PlatformError('File storage is not configured for this command.')
  const events = await processDueEvents({
    db: deps.db,
    transport,
    liveKeys: paystackDepsOf(transport).liveKeys,
    mailer: deps.mailer,
    storage,
  })
  const delivered = await deliverMissed({ db: deps.db, mailer: deps.mailer, storage })
  // Card checkouts started from a payment link: checked whatever finance.paystack says (decision
  // 0091). The flag gates only starting one, so turning it off never leaves a payment unchecked.
  const checkouts = await checkDueCheckouts({
    db: deps.db,
    transport,
    liveKeys: paystackDepsOf(transport).liveKeys,
    mailer: deps.mailer,
    storage,
  })
  const organizations = await organizationsWithLiveConnections(deps.db)
  const tally: SweepTally = {
    done: 0,
    busy: 0,
    no_connection: 0,
    feature_off: 0,
    stopped: 0,
    key_rejected: 0,
    refusing: 0,
    paused: 0,
    budget: 0,
    failed: 0,
    assigned: 0,
    failedAccounts: 0,
    deferred: 0,
  }
  let queued = 0
  let companies = 0
  for (const organizationId of organizations) {
    try {
      if (!(await availabilityForOrganization(deps.db, organizationId)).has('finance.paystack')) {
        tally.feature_off++
        continue
      }
      queued += (await seedNeeded(deps.db, organizationId)).inserted
      for (const entityId of await companiesDue(deps.db, organizationId, deps.now())) {
        companies++
        try {
          const run = await runVirtualAccounts(deps.db, organizationId, entityId, {
            transport,
            now: deps.now,
          })
          tally[run.outcome]++
          tally.assigned += run.assigned
          tally.failedAccounts += run.failed
          tally.deferred += run.deferred
        } catch (error) {
          logger.error('finance paystack-sweep: a company failed to run', {
            organizationId,
            entityId,
            ...errorSummary(error),
          })
          tally.failed++
        }
      }
    } catch (error) {
      logger.error('finance paystack-sweep: an organization failed', {
        organizationId,
        ...errorSummary(error),
      })
      tally.failed++
    }
  }
  deps.io.print(
    `Unsent connections cancelled: ${cancelled}. Payments checked: ${events.verified + events.queued + events.ignored + events.failed} (receipted ${events.verified}, to Unmatched money in ${events.queued}, not money ${events.ignored}, to try again ${events.failed}, given up ${events.givenUp}). Receipts emailed late: ${delivered}. Card checkouts checked: ${checkouts.checked} (paid ${checkouts.paid}, expired ${checkouts.expired}, waiting ${checkouts.waiting}, Paystack didn't answer ${checkouts.failed}). Organizations: ${organizations.length}. Buyers queued: ${queued}. Companies run: ${companies}. Accounts given: ${tally.assigned}. Need attention: ${tally.failedAccounts}. Waiting to try again: ${tally.deferred}. Stopped by Paystack: ${tally.key_rejected + tally.refusing}. Paused from the console: ${tally.stopped}. Running elsewhere: ${tally.busy}. Failed to run: ${tally.failed}.`,
  )
}

/** Accounts a run reads at most, and how long it may take (plan §5). */
/** Accounts looked at in one run at most (each is quick when nothing is new). */
const SETTLEMENT_LINEAGES = 1000
/** How long a run may read: the next hourly run carries on with the rest. */
const SETTLEMENT_BUDGET_MS = 5 * 60_000

/**
 * `finance paystack-settlements` (Finance slice 13 plan §2 rule 2, §5; decisions 0064, 0092),
 * hourly from cron: every Paystack account due (from 06:00 Lagos, those not yet read without an
 * error today, and any whose backoff has passed), one at a time, until the 5 minutes are up,
 * never gated. An account that fails, even in the database, is counted and the rest carry on.
 * Counts only, never a name.
 */
async function paystackSettlements(deps: CommandDeps, parsed: Parsed): Promise<void> {
  if (!deps.scheduled) await requireSuperAdmin(deps.db, parsed.by, deps.operator)
  const transport = deps.paystack
  if (!transport) throw new PlatformError('Paystack is not configured for this command.')
  const liveKeys = paystackDepsOf(transport).liveKeys
  const started = deps.now()
  const lineages = await lineagesDue(deps.db, {
    liveKeys,
    limit: SETTLEMENT_LINEAGES,
    dueAt: started,
  })
  const tally: Record<PullOutcome, number> = {
    done: 0,
    busy: 0,
    no_connection: 0,
    key_rejected: 0,
    failed: 0,
    budget: 0,
  }
  const sums = { stored: 0, flagged: 0, waiting: 0, placed: 0, left: 0 }
  const pullDeps = { db: deps.db, transport, liveKeys, mailer: deps.mailer, storage: deps.storage }
  for (const lineage of lineages) {
    if (deps.now().getTime() - started.getTime() > SETTLEMENT_BUDGET_MS) {
      sums.left++
      continue
    }
    try {
      const run = await readSettlements(pullDeps, lineage)
      tally[run.outcome]++
      sums.stored += run.stored
      sums.flagged += run.flagged
      sums.waiting += run.waiting
      sums.placed += run.placed
    } catch (error) {
      // readSettlements never throws; this is the last guard so one account can't stop the run.
      tally.failed++
      logger.error('paystack settlements: an account could not be read', {
        organizationId: lineage.organizationId,
        entityId: lineage.entityId,
        ...errorSummary(error),
      })
    }
  }
  deps.io.print(
    `Paystack accounts: ${lineages.length}. Read: ${tally.done + tally.budget}. Settlements stored: ${sums.stored} (flagged ${sums.flagged}). Waiting for a payment to be confirmed: ${sums.waiting}. Payments placed first: ${sums.placed}. Running elsewhere or waiting to try again: ${tally.busy}. Key refused: ${tally.key_rejected}. Paystack didn't answer: ${tally.failed}. Left for the next run: ${sums.left}.`,
  )
}

export async function financeCommand(deps: CommandDeps, parsed: Parsed): Promise<void> {
  switch (parsed.positionals[0]) {
    case 'catch-up':
      return runCatchUps(deps, parsed)
    case 'credit-notes-send':
      return sendCreditNotes(deps, parsed)
    case 'paystack-sweep':
      return paystackSweep(deps, parsed)
    case 'paystack-settlements':
      return paystackSettlements(deps, parsed)
    default:
      deps.io.print(FINANCE_HELP)
  }
}
