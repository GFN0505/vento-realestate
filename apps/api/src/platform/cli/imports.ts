import { sweepImports } from '@/modules/imports/import-jobs'
import { requireSuperAdmin } from '../super-admins'
import type { CommandDeps, Parsed } from './context'

export const IMPORTS_HELP = `Usage: pnpm imports <command>
  sweep       daily from cron (VENTO_CRON=1): discards spreadsheet imports left staged and
              unused for 24 hours (their rows go), and deletes imports discarded over 7 days
              ago; by hand needs --by <super-admin email>. Imported and undone imports are
              history and are never touched.`

/** Daily from the scheduler, beside files sweep; by hand it needs a super-admin's --by. */
async function runSweep(deps: CommandDeps, parsed: Parsed): Promise<void> {
  if (!deps.scheduled) await requireSuperAdmin(deps.db, parsed.by, deps.operator)
  const { discarded, deleted } = await sweepImports(deps.db, deps.now())
  deps.io.print(
    `Unused imports discarded: ${discarded}. Old discarded imports deleted: ${deleted}.`,
  )
}

export async function importsCommand(deps: CommandDeps, parsed: Parsed): Promise<void> {
  switch (parsed.positionals[0]) {
    case 'sweep':
      return runSweep(deps, parsed)
    default:
      deps.io.print(IMPORTS_HELP)
  }
}
