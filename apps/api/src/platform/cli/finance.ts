import { errorSummary } from '@/lib/error-summary'
import { logger } from '@/lib/logger'
import { drainAll } from '@/modules/finance/taxes/credit-note-send'
import { type CatchUpRun, runCatchUp, unfinishedCatchUps } from '@/modules/ledger/seam'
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
              --by <super-admin email>.`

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

export async function financeCommand(deps: CommandDeps, parsed: Parsed): Promise<void> {
  switch (parsed.positionals[0]) {
    case 'catch-up':
      return runCatchUps(deps, parsed)
    case 'credit-notes-send':
      return sendCreditNotes(deps, parsed)
    default:
      deps.io.print(FINANCE_HELP)
  }
}
