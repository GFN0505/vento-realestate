import {
  type leaveLineInput,
  moneyText,
  STATEMENT_MESSAGES,
  type StatementLineRow,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { STATEMENT_TARGET } from './commit'
import { assertLineOpen, lineInScope, lockLine } from './line'
import { lineRow } from './line-rows'

// **Leave for later** (Finance slice 14 plan §2 rule 9; Finance create, no approval): the latest
// note on an unmatched credit, by and at. It locks only the line (a match holds the sale, then the
// line, so this can't cross it). The line stays in the queue and the balance check; earlier notes
// stay in the audit trail. The note is the audit's `after`; never the narration.

export async function leaveLine(
  ctx: ServiceContext,
  input: z.output<typeof leaveLineInput>,
): Promise<StatementLineRow> {
  return ctx.db.transaction(async (tx) => {
    await lineInScope(tx, ctx, input.lineId)
    const line = await lockLine(tx, ctx, input.lineId)
    assertLineOpen(line)
    if (line.direction !== 'credit') {
      throw conflict('line_direction', STATEMENT_MESSAGES.line_direction)
    }
    await tx.execute(sql`update bank_statement_lines set left_note = ${input.note},
        left_by_user_id = ${ctx.user.id}, left_at = now(), updated_at = now()
      where organization_id = ${ctx.organizationId} and id = ${line.id} and match is null`)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.bank_statement.line_left',
      actor: actorOf(ctx),
      target: {
        type: STATEMENT_TARGET,
        id: line.statementId,
        label: moneyText(line.amount, line.currency),
      },
      after: { note: input.note },
      metadata: {
        lineId: line.id,
        entityId: line.entityId,
        amount: line.amount,
        currency: line.currency,
      },
    })
    return lineRow(tx, ctx.organizationId, line.id)
  })
}
