import {
  type CheckWhy,
  checkWords,
  REQUEUE_REVERSAL_REASONS,
  type ReversalReason,
  receiptRef,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { recordAudit } from '@/modules/audit/audit.service'

// What Payments may use of bank statements (Finance slice 14 plan §2 rule 12): a receipt's
// reversal, in its approving transaction, holds the line matched to the receipt right after the
// receipt (the lock order: sale → receipt → line), then reopens it for the reasons that say the
// money is still to be placed: the wrong sale, the wrong amount, other, and recorded twice (the
// line then links to the receipt that remains, on Check again). *Recalled by the bank* and *AML
// review* leave it matched, with "RCT-0031 was reversed · …": the recall's debit on a later
// statement explains the money.

type Actor = { userId: string; name: string }

const REOPENS: ReadonlySet<ReversalReason> = new Set([
  ...REQUEUE_REVERSAL_REASONS,
  'recorded_twice',
])

export async function holdLineForReversal(
  tx: DbOrTx,
  organizationId: string,
  receiptId: string,
): Promise<void> {
  await tx.execute(sql`select 1 from bank_statement_lines
    where organization_id = ${organizationId} and receipt_id = ${receiptId}
      and match in ('receipt_linked', 'receipt_recorded')
    for update`)
}

/** After the reversal row is written: the line back to match, else nothing. */
export async function reopenReversedLine(
  tx: DbOrTx,
  organizationId: string,
  receipt: { id: string; number: number | null; reason: ReversalReason },
  actor: Actor,
): Promise<boolean> {
  if (!REOPENS.has(receipt.reason)) return false
  const why: CheckWhy = {
    why: 'reopened',
    receipt: receiptRef(receipt.number ?? 0),
    reason: receipt.reason,
  }
  const r = await tx.execute<{
    id: string
    statement_id: string
    entity_id: string
    amount: string
    currency: string
    match: string
  }>(sql`
    update bank_statement_lines l set match = null, receipt_id = null, posted_on = null,
      matched_by_user_id = null, matched_at = null, matched_digest = null,
      reopened_at = now(), proposal = 'check', proposed_receipt_id = null,
      proposed_settlement_id = null, proposed_subscription_id = null, candidate_ids = '{}',
      proposal_note = ${checkWords(why).slice(0, 200)}, proposed_at = clock_timestamp(),
      updated_at = now()
    from (select id, match::text as was from bank_statement_lines
      where organization_id = ${organizationId} and receipt_id = ${receipt.id}
        and match in ('receipt_linked', 'receipt_recorded')) o
    where l.organization_id = ${organizationId} and l.id = o.id
    returning l.id, l.statement_id, l.entity_id, l.amount::text as amount, l.currency, o.was as match`)
  const line = r.rows[0]
  if (!line) return false
  await recordAudit(tx, {
    organizationId,
    action: 'finance.bank_statement.line_reopened',
    actor,
    target: {
      type: 'bank_statement',
      id: line.statement_id,
      label: receiptRef(receipt.number ?? 0),
    },
    before: { match: line.match },
    after: { match: null },
    metadata: {
      lineId: line.id,
      entityId: line.entity_id,
      receiptId: receipt.id,
      reason: receipt.reason,
      amount: line.amount,
      currency: line.currency,
    },
  })
  return true
}
