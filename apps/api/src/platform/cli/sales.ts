import { sweepSales } from '@/modules/sales/settle'
import { requireSuperAdmin } from '../super-admins'
import type { CommandDeps, Parsed } from './context'

export const SALES_HELP = `Usage: pnpm sales <command>
  sweep       every 15 minutes from cron (VENTO_CRON=1): reservations past their end expire and
              offers past their date with nothing received lapse; application links past
              14 days expire, and applications kept 90 days are erased (declined, never
              reviewed, ended links' names and phones); by hand needs --by <super-admin email>
Every write on a unit settles it first too, so this keeps the grid and Home current.`

/** Every 15 minutes from the scheduler; by hand it needs a super-admin's --by. Counts only. */
async function runSweep(deps: CommandDeps, parsed: Parsed): Promise<void> {
  if (!deps.scheduled) await requireSuperAdmin(deps.db, parsed.by, deps.operator)
  const counts = await sweepSales(deps.db, deps.now())
  deps.io.print(
    `Units settled: ${counts.units}. Reservations ended: ${counts.expired}. Offers lapsed: ${counts.lapsed}. Application links expired: ${counts.applications}. Applications erased: ${counts.applicationsErased}.`,
  )
}

export async function salesCommand(deps: CommandDeps, parsed: Parsed): Promise<void> {
  switch (parsed.positionals[0]) {
    case 'sweep':
      return runSweep(deps, parsed)
    default:
      deps.io.print(SALES_HELP)
  }
}
