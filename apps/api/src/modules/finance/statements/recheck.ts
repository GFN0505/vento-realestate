import { actorOf, type ServiceContext } from '@/access/context'
import { recordAudit } from '@/modules/audit/audit.service'
import { accountInScope, lockAccountStatements } from './access'
import { STATEMENT_TARGET } from './commit'
import { propose } from './propose'
import { statementInScope } from './undo'

// **Check again** (Finance slice 14 plan §2 rule 5): the exact rules re-run on the statement's
// unmatched lines, for example after a receipt is recorded elsewhere, settlements are read or a
// duplicate receipt is reversed. Under the account's lock, as Import; only lines whose proposal
// changes are written (their digest moves, so a page that read the old one is told to look again).

export async function recheckStatement(
  ctx: ServiceContext,
  input: { statementId: string },
  today: string,
): Promise<{ changed: number }> {
  return ctx.db.transaction(async (tx) => {
    const s = await statementInScope(tx, ctx, input.statementId)
    await lockAccountStatements(tx, ctx.organizationId, s.collection_account_id)
    const account = await accountInScope(tx, ctx, s.collection_account_id)
    const changed = await propose(tx, ctx.organizationId, s.id, today)
    // Nothing changed is nothing to keep in the trail.
    if (changed > 0) {
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'finance.bank_statement.rechecked',
        actor: actorOf(ctx),
        target: { type: STATEMENT_TARGET, id: s.id, label: account.label },
        metadata: { entityId: s.entity_id, collectionAccountId: account.id, changed },
      })
    }
    return { changed }
  })
}
