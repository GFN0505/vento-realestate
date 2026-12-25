import { sweepAsk } from '@/ai/ask/sweep'
import { requireSuperAdmin } from '../super-admins'
import type { CommandDeps, Parsed } from './context'

export const ASK_HELP = `Usage: pnpm ask <command>
  sweep       daily from cron (VENTO_CRON=1): erases Ask's question text and answers on day 90
              (outcome, model, tokens and timing stay) and fails questions left without an
              answer for 5 minutes; by hand needs --by <super-admin email>
Never prints a question: counts only.`

/** Daily from the scheduler; by hand it needs a super-admin's --by. Counts only. */
async function runSweep(deps: CommandDeps, parsed: Parsed): Promise<void> {
  if (!deps.scheduled) await requireSuperAdmin(deps.db, parsed.by, deps.operator)
  const counts = await sweepAsk(deps.db, deps.now())
  deps.io.print(`Questions erased: ${counts.erased}. Questions failed: ${counts.failed}.`)
}

export async function askCommand(deps: CommandDeps, parsed: Parsed): Promise<void> {
  switch (parsed.positionals[0]) {
    case 'sweep':
      return runSweep(deps, parsed)
    default:
      deps.io.print(ASK_HELP)
  }
}
