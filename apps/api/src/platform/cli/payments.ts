import { runReminders } from '@/modules/payments/reminders/run'
import { requireSuperAdmin } from '../super-admins'
import type { CommandDeps, Parsed } from './context'

export const PAYMENTS_HELP = `Usage: pnpm payments <command>
  remind      daily at 08:00 Lagos from cron (VENTO_CRON=1): emails each buyer the reminders
              due today (3 days before a due date, on the day, 7 and 30 days after, with a
              2-day catch-up) for organizations that turned automatic reminders on and have
              Finance. At most one a sale a day; a send that never reported back is never
              repeated. Nothing is sent from 20:00 to 08:00 Lagos. By hand it needs
              --by <super-admin email>.`

/** Daily from the scheduler; by hand it needs a super-admin's --by. Counts only, never names. */
async function runRemind(deps: CommandDeps, parsed: Parsed): Promise<void> {
  if (!deps.scheduled) await requireSuperAdmin(deps.db, parsed.by, deps.operator)
  const run = await runReminders(deps.db, deps.mailer, deps.now)
  if (run.status === 'quiet_hours') {
    deps.io.print('Quiet hours in Lagos: nothing sent.')
    return
  }
  const total = run.organizations.reduce(
    (t, o) => ({
      sent: t.sent + o.sent,
      failed: t.failed + o.failed,
      retried: t.retried + o.retried,
      noEmail: t.noEmail + o.skipped.noEmail,
      promised: t.promised + o.skipped.promised,
      remindedToday: t.remindedToday + o.skipped.remindedToday,
    }),
    { sent: 0, failed: 0, retried: 0, noEmail: 0, promised: 0, remindedToday: 0 },
  )
  deps.io.print(
    `Organizations: ${run.organizations.length}. Reminders sent: ${total.sent}. Failed: ${total.failed} (retried today: ${total.retried}). Skipped: ${total.noEmail} no email, ${total.promised} promised to pay, ${total.remindedToday} reminded today already. Marked unknown: ${run.unknown}.`,
  )
}

export async function paymentsCommand(deps: CommandDeps, parsed: Parsed): Promise<void> {
  switch (parsed.positionals[0]) {
    case 'remind':
      return runRemind(deps, parsed)
    default:
      deps.io.print(PAYMENTS_HELP)
  }
}
