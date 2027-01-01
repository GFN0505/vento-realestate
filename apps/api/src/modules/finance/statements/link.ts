import {
  ALREADY_RECORDED_DAYS,
  DUPLICATE_WINDOW_DAYS,
  dueDateText,
  moneyText,
  receiptRef,
  SETTLEMENT_MATCH_DAYS,
  STATEMENT_MESSAGES,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { conflict, isUniqueViolation } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { accountInScope } from './access'
import { STATEMENT_TARGET } from './commit'
import { assertLineOpen, type LineRow, lineDigest, lineInScope, lockLine } from './line'

// **Link** (Finance slice 14 plan §2 rules 6–7): a line explained by a receipt already recorded
// into the account (rule 1) or by Paystack's settlement into it (rule 2). Nothing posts: the
// receipt or the settlement already did. The target is held FOR SHARE before the line FOR UPDATE
// (a receipt's reversal takes the receipt FOR UPDATE, then the line: the same order), so a
// receipt reversed meanwhile is never linked. A line on or before the books' start links only to
// a receipt; a settlement into another account is never linked (rule 2b).

export type LinkTarget = { receiptId: string } | { settlementId: string }

type Done = {
  match: 'receipt_linked' | 'settlement_linked'
  receipt: { id: string; number: string } | null
}

async function receiptFits(
  tx: DbOrTx,
  organizationId: string,
  line: LineRow,
  receiptId: string,
): Promise<{ number: number | null } | null> {
  const r = await tx.execute<{ number: number | null }>(sql`
    select r.number from receipts r
    where r.organization_id = ${organizationId} and r.id = ${receiptId}
      and r.kind = 'receipt' and r.status <> 'reversed'
      and r.collection_account_id = ${line.collectionAccountId}
      and r.currency = ${line.currency} and r.amount = ${line.amount}
      and (abs(r.received_on - ${line.lineOn}::date) <= ${ALREADY_RECORDED_DAYS}
        -- The duplicate window when the references agree (owner: the line path's refusal of a
        -- possible duplicate points here).
        or (${line.reference}::text is not null
          and lower(regexp_replace(r.bank_reference, '\\s', '', 'g'))
            = lower(regexp_replace(${line.reference}::text, '\\s', '', 'g'))
          and abs(r.received_on - ${line.lineOn}::date) <= ${DUPLICATE_WINDOW_DAYS}))
    for share of r`)
  return r.rows[0] ?? null
}

async function settlementFits(
  tx: DbOrTx,
  organizationId: string,
  line: LineRow,
  settlementId: string,
): Promise<{ settled_on: string } | null> {
  const r = await tx.execute<{ settled_on: string }>(sql`
    select p.settled_on::text as settled_on from paystack_settlements p
    where p.organization_id = ${organizationId} and p.id = ${settlementId}
      and p.entity_id = ${line.entityId}
      and p.bank_account_id = ${line.collectionAccountId}
      and p.currency = ${line.currency} and p.effective_amount = ${line.amount}
      and p."check" <> 'not_naira'
      and abs(p.settled_on - ${line.lineOn}::date) <= ${SETTLEMENT_MATCH_DAYS}
    for share of p`)
  return r.rows[0] ?? null
}

function assertLinkable(line: LineRow, target: LinkTarget) {
  if (line.direction !== 'credit')
    throw conflict('line_direction', STATEMENT_MESSAGES.line_direction)
  const beforeStart = line.startOn !== null && line.lineOn <= line.startOn
  if (beforeStart && 'settlementId' in target) {
    throw conflict('line_before_start', STATEMENT_MESSAGES.line_before_start)
  }
}

/** Already linked to this target by this person: the same submit again. */
function replayed(line: LineRow, ctx: ServiceContext, target: LinkTarget): boolean {
  if (line.matchedByUserId !== ctx.user.id) return false
  if ('receiptId' in target) {
    return line.match === 'receipt_linked' && line.receiptId === target.receiptId
  }
  return line.match === 'settlement_linked' && line.settlementId === target.settlementId
}

/**
 * Links the line in the caller's transaction. `digest` (Confirm) also requires the proposal the
 * page read; Link one by one doesn't.
 */
export async function linkLineIn(
  tx: DbOrTx,
  ctx: ServiceContext,
  lineId: string,
  target: LinkTarget,
  digest: string | null = null,
): Promise<Done> {
  const seen = await lineInScope(tx, ctx, lineId)
  const account = await accountInScope(tx, ctx, seen.collectionAccountId)
  assertLinkable(seen, target)
  let receipt: { id: string; number: string } | null = null
  let settledOn: string | null = null
  if ('receiptId' in target) {
    const r = await receiptFits(tx, ctx.organizationId, seen, target.receiptId)
    if (!r) throw conflict('not_a_candidate', STATEMENT_MESSAGES.receipt_not_candidate)
    receipt = { id: target.receiptId, number: receiptRef(r.number ?? 0) }
  } else {
    const p = await settlementFits(tx, ctx.organizationId, seen, target.settlementId)
    if (!p) throw conflict('not_a_candidate', STATEMENT_MESSAGES.settlement_not_candidate)
    settledOn = p.settled_on
  }
  const line = await lockLine(tx, ctx, lineId)
  const match = 'receiptId' in target ? 'receipt_linked' : 'settlement_linked'
  if (replayed(line, ctx, target)) return { match, receipt }
  assertLineOpen(line)
  if (digest !== null && lineDigest(line) !== digest) {
    throw conflict('stale', STATEMENT_MESSAGES.changed)
  }
  await tx.execute(sql`update bank_statement_lines set match = ${match}::bank_line_match,
      receipt_id = ${'receiptId' in target ? target.receiptId : null}::uuid,
      paystack_settlement_id = ${'settlementId' in target ? target.settlementId : null}::uuid,
      matched_by_user_id = ${ctx.user.id}, matched_at = now(), updated_at = now()
    where organization_id = ${ctx.organizationId} and id = ${line.id} and match is null`)
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.bank_statement.line_matched',
    actor: actorOf(ctx),
    target: { type: STATEMENT_TARGET, id: line.statementId, label: account.label },
    after: {
      linkedTo: receipt ? receipt.number : `Paystack settlement · ${dueDateText(settledOn ?? '')}`,
      amount: moneyText(line.amount, line.currency),
      day: dueDateText(line.lineOn),
    },
    metadata: {
      lineId: line.id,
      entityId: line.entityId,
      collectionAccountId: line.collectionAccountId,
      match,
      proposal: line.proposal,
      receiptId: 'receiptId' in target ? target.receiptId : null,
      paystackSettlementId: 'settlementId' in target ? target.settlementId : null,
      amount: line.amount,
      currency: line.currency,
      lineOn: line.lineOn,
    },
  })
  return { match, receipt }
}

/** The one-to-one unique indexes decide a race the locks didn't (two lines, one receipt). */
export function linkTaken(error: unknown): unknown {
  if (
    isUniqueViolation(error, 'bank_statement_lines_receipt_unique') ||
    isUniqueViolation(error, 'bank_statement_lines_settlement_unique')
  ) {
    return conflict('not_a_candidate', 'That record is already matched to another line.')
  }
  return error
}

/** Link (finance.create), one line. */
export async function linkLine(
  ctx: ServiceContext,
  input: { lineId: string } & LinkTarget,
): Promise<Done> {
  const target: LinkTarget =
    'receiptId' in input ? { receiptId: input.receiptId } : { settlementId: input.settlementId }
  try {
    return await ctx.db.transaction((tx) => linkLineIn(tx, ctx, input.lineId, target))
  } catch (error) {
    throw linkTaken(error)
  }
}
