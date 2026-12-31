import {
  alreadyExplainedMessage,
  type explainSettlementInput,
  lagosTodayIso,
  NOTHING_TO_EXPLAIN_MESSAGE,
  paystackSettlementSourceLabel,
  type SettlementRow,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { settlementCompany, settlementRowOf } from './read-settlements'

// **Mark explained** (Finance slice 13 plan §2 rule 5; Finance create, no approval: it changes no
// figure). A note on a flagged settlement, once (0129 and the table's check hold it too). It
// clears the card's flag only: the close checklist compares balances, so Paystack clearing stays
// open until the accountant's journal or a reversal puts it right. Audited with the note (its
// `after`) and the check; nothing else.

export async function explainSettlement(
  ctx: ServiceContext,
  input: z.output<typeof explainSettlementInput>,
): Promise<SettlementRow> {
  return ctx.db.transaction(async (tx) => {
    const { entityId } = await settlementCompany(tx, ctx, input.id)
    const r = await tx.execute<{
      check: string
      settled_on: string
      explained_at: string | null
      explained_by: string | null
    }>(sql`select s."check"::text as "check", s.settled_on::text as settled_on,
        s.explained_at::text as explained_at, u.name as explained_by
      from paystack_settlements s
      left join users u on u.id = s.explained_by_user_id
      where s.organization_id = ${ctx.organizationId} and s.id = ${input.id}
      for update of s`)
    const row = r.rows[0]
    if (!row) throw notFound()
    if (row.check === 'agrees') throw conflict('nothing_to_explain', NOTHING_TO_EXPLAIN_MESSAGE)
    if (row.explained_at) {
      const on = lagosTodayIso(new Date(row.explained_at))
      throw conflict(
        'already_explained',
        alreadyExplainedMessage(row.explained_by ?? 'Someone', on),
      )
    }
    await tx.execute(sql`update paystack_settlements set explained_note = ${input.note},
        explained_by_user_id = ${ctx.user.id}, explained_at = now(), updated_at = now()
      where organization_id = ${ctx.organizationId} and id = ${input.id}`)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.paystack.settlement_explained',
      actor: actorOf(ctx),
      target: {
        type: 'paystack_settlement',
        id: input.id,
        label: paystackSettlementSourceLabel(row.settled_on),
      },
      after: { note: input.note },
      metadata: { entityId, settlementId: input.id, check: row.check },
    })
    const out = await settlementRowOf(tx, ctx.organizationId, entityId, input.id)
    if (!out) throw notFound()
    return out
  })
}
