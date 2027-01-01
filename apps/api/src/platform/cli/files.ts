import { sweepFiles } from '@/modules/files/sweep'
import { deleteOldProofs } from '@/modules/payments/transfer-notices/proof-retention'
import { PlatformError } from '../platform-error'
import { requireSuperAdmin } from '../super-admins'
import type { CommandDeps, Parsed } from './context'

export const FILES_HELP = `Usage: pnpm files <command>
  sweep       daily from cron (VENTO_CRON=1): deletes uploads no record took within 24 hours
              (unfinished, refused, or never attached), rows and bytes, retries cancels the
              bucket refused, removes the incoming copy of attached files, finishes the kept copy
              of an accepted application's files, lets go of buyers' bank receipts 90 days
              after their transfer notice closed, and deletes released files; by hand needs
              --by <super-admin email>. Nothing under kept/ is ever deleted.`

/** Daily from the scheduler, like approvals expire; by hand it needs a super-admin's --by. */
async function runSweep(deps: CommandDeps, parsed: Parsed): Promise<void> {
  if (!deps.scheduled) await requireSuperAdmin(deps.db, parsed.by, deps.operator)
  if (!deps.storage) throw new PlatformError('File storage is not configured for this command.')
  // First, so the files pass below removes the receipts it releases in the same run.
  const proofs = await deleteOldProofs(deps.db, deps.now())
  const { deleted, incomingCleared, reviewRemoved, copiesSettled, objectsFailed } =
    await sweepFiles(deps.db, deps.storage, deps.now())
  const line = `Unused uploads deleted: ${deleted}. Incoming copies of kept files removed: ${incomingCleared}. Released files removed: ${reviewRemoved}. Accepted application files kept: ${copiesSettled}. Bank receipts past 90 days released: ${proofs}.`
  deps.io.print(
    objectsFailed > 0
      ? `${line} ${objectsFailed} failed and will be retried next run; see the log.`
      : line,
  )
}

export async function filesCommand(deps: CommandDeps, parsed: Parsed): Promise<void> {
  switch (parsed.positionals[0]) {
    case 'sweep':
      return runSweep(deps, parsed)
    default:
      deps.io.print(FILES_HELP)
  }
}
