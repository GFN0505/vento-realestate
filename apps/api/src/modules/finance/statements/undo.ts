import { STATEMENT_MESSAGES } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { accountInScope, companySql, lockAccountStatements } from './access'
import { STATEMENT_TARGET } from './commit'

// **Undo** an import (Finance slice 14 plan §2 rule 1; decision 0094): within 7 days and only
// while no line is matched (nothing posted from the statement then, so removing it removes
// nothing of the books). Under the account's lock, as Import. The lines go first (the guard lets
// only this path delete them: `vento.statement_undo` names the statement, for this transaction
// only), then the statement, and the job is `undone`. Once anything is matched, corrections are
// reversals. A journal drafted, sent or posted to clear a line (PR 2) keeps the statement too;
// a discarded one lets go of its line (the one change 0135 allows it).

type Statement = {
  id: string
  entity_id: string
  collection_account_id: string
  import_job_id: string
  lines: number
  open: boolean
}

export async function statementInScope(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  id: string,
): Promise<Statement> {
  const scope = companySql(ctx, 's')
  if (scope === null) throw notFound()
  const r = await tx.execute<Statement>(sql`
    select s.id, s.entity_id, s.collection_account_id, s.import_job_id, s.lines,
      (j.status = 'imported' and j.undo_until > now()) as open
    from bank_statements s
    join import_jobs j on j.organization_id = s.organization_id and j.id = s.import_job_id
    where s.organization_id = ${ctx.organizationId} and s.id = ${id} ${scope}`)
  const s = r.rows[0]
  if (!s) throw notFound()
  return s
}

export async function undoStatement(
  ctx: ServiceContext,
  input: { statementId: string },
): Promise<{ undone: true }> {
  return ctx.db.transaction(async (tx) => {
    const seen = await statementInScope(tx, ctx, input.statementId)
    await lockAccountStatements(tx, ctx.organizationId, seen.collection_account_id)
    const account = await accountInScope(tx, ctx, seen.collection_account_id)
    await tx.execute(sql`select 1 from import_jobs where organization_id = ${ctx.organizationId}
      and id = ${seen.import_job_id} for update`)
    const s = await statementInScope(tx, ctx, input.statementId)
    if (!s.open) throw conflict('undo_expired', STATEMENT_MESSAGES.undo_expired)
    // Lines are matched only under their own lock: take them all, then count.
    const lines = await tx.execute<{ matched: number }>(sql`
      select count(*) filter (where match is not null)::int as matched from (
        select match from bank_statement_lines
        where organization_id = ${ctx.organizationId} and statement_id = ${s.id}
        for update) l`)
    const matched = lines.rows[0]?.matched ?? 0
    if (matched > 0) throw conflict('undo_matched', STATEMENT_MESSAGES.undo_matched(matched))
    // A live or posted journal that clears a line keeps the statement; a discarded one lets go.
    const named = await tx.execute<{ n: number }>(sql`select count(*)::int as n
      from journal_drafts d join bank_statement_lines l on l.organization_id = d.organization_id
        and l.id = d.clears_statement_line_id
      where d.organization_id = ${ctx.organizationId} and l.statement_id = ${s.id}
        and d.status in ('draft', 'sent', 'posted')`)
    const journals = named.rows[0]?.n ?? 0
    if (journals > 0) throw conflict('undo_matched', STATEMENT_MESSAGES.undo_journal(journals))
    await tx.execute(sql`select set_config('vento.statement_undo', ${s.id}, true)`)
    // 0135 allows this one change on a discarded journal, under the same setting.
    await tx.execute(sql`update journal_drafts d set clears_statement_line_id = null,
        updated_at = now()
      from bank_statement_lines l
      where d.organization_id = ${ctx.organizationId} and d.status = 'discarded'
        and l.organization_id = d.organization_id and l.id = d.clears_statement_line_id
        and l.statement_id = ${s.id}`)
    await tx.execute(sql`delete from bank_statement_lines
      where organization_id = ${ctx.organizationId} and statement_id = ${s.id}`)
    await tx.execute(sql`select set_config('vento.statement_undo', '', true)`)
    await tx.execute(sql`delete from bank_statements
      where organization_id = ${ctx.organizationId} and id = ${s.id}`)
    await tx.execute(sql`update import_jobs set status = 'undone', undone_at = now(),
        undone_by_user_id = ${ctx.user.id}, updated_at = now()
      where organization_id = ${ctx.organizationId} and id = ${s.import_job_id}`)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.bank_statement.undone',
      actor: actorOf(ctx),
      target: { type: STATEMENT_TARGET, id: s.id, label: account.label },
      metadata: {
        entityId: s.entity_id,
        collectionAccountId: s.collection_account_id,
        importJobId: s.import_job_id,
        lines: s.lines,
      },
    })
    return { undone: true as const }
  })
}
