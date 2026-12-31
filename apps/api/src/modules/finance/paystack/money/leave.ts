import {
  CLOSE_NAIRA_MESSAGE,
  paidText,
  type UnmatchedRow,
  type unmatchedNoteInput,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { unmatchedRowOf } from './read-unmatched'
import { UNMATCHED_TARGET } from './unmatched'
import { assertQueueOpen, lockQueueRow, type QueueRow } from './unmatched-row'

// **Leave for later** and **Close · refunded in Paystack** (Finance slice 13 plan §2 rules 7–8;
// Finance create, no approval). Each locks only the row (nothing else is touched, so it can't
// cross a match's lock order: a match holds the sale, then the row) and refuses a row that isn't
// open with who matched or closed it.
//  - Leave for later writes the latest note on an open row, by and at. The row stays open, so the
//    close checklist still counts it; earlier notes stay in the audit trail.
//  - Close is for money in another currency only, which posted nothing (Paystack shows no rate,
//    §13 Q5): dismissed, with the note, final. Naira is matched, never closed (`close_naira`).
// The note is the audit's `after`; never the payer's name or narration.

type Note = z.output<typeof unmatchedNoteInput>

const label = (row: QueueRow) => paidText(row.amount, row.currency)

async function onRow(
  ctx: ServiceContext,
  id: string,
  change: (tx: DbOrTx, row: QueueRow) => Promise<void>,
): Promise<UnmatchedRow> {
  await ctx.db.transaction(async (tx) => {
    const row = await lockQueueRow(tx, ctx, id)
    assertQueueOpen(row)
    await change(tx, row)
  })
  return unmatchedRowOf(ctx, id)
}

export function leaveUnmatched(ctx: ServiceContext, input: Note): Promise<UnmatchedRow> {
  return onRow(ctx, input.id, async (tx, row) => {
    await tx.execute(sql`update unmatched_money set left_note = ${input.note},
        left_by_user_id = ${ctx.user.id}, left_at = now(), updated_at = now()
      where organization_id = ${ctx.organizationId} and id = ${row.id}`)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.unmatched.left',
      actor: actorOf(ctx),
      target: { type: UNMATCHED_TARGET, id: row.id, label: label(row) },
      after: { note: input.note },
      metadata: { entityId: row.entityId, amount: row.amount, currency: row.currency },
    })
  })
}

export function closeUnmatched(ctx: ServiceContext, input: Note): Promise<UnmatchedRow> {
  return onRow(ctx, input.id, async (tx, row) => {
    if (row.currency === 'NGN') throw conflict('close_naira', CLOSE_NAIRA_MESSAGE)
    await tx.execute(sql`update unmatched_money set status = 'dismissed',
        closed_note = ${input.note}, closed_by_user_id = ${ctx.user.id}, closed_at = now(),
        updated_at = now()
      where organization_id = ${ctx.organizationId} and id = ${row.id}`)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.unmatched.dismissed',
      actor: actorOf(ctx),
      target: { type: UNMATCHED_TARGET, id: row.id, label: label(row) },
      before: { status: 'open' },
      after: { status: 'dismissed', note: input.note },
      metadata: { entityId: row.entityId, amount: row.amount, currency: row.currency },
    })
  })
}
