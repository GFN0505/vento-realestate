import {
  type Allocation,
  allocate,
  allocationDigest,
  BANK_REFERENCE_MAX,
  DUPLICATE_WINDOW_DAYS,
  dueDateText,
  looksLikeCash,
  maskEmail,
  moneyText,
  type PossibleDuplicateData,
  type ReceiptFx,
  type RecordReceiptParsed,
  receiptRef,
  referenceKey,
  STATEMENT_MESSAGES,
  subscriptionRef,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { type Books, holdBooks, readBooks } from '@/modules/ledger/seam'
import { scheduleOf } from '@/modules/payments/money-read'
import {
  type MoneySubscription,
  subscriptionInScope,
  subscriptionNow,
} from '@/modules/payments/receipt-access'
import { allocatable, assertTakesMoney, lockBuyerKey } from '@/modules/payments/receipt-parts'
import { lockBuyerCash, recordReceiptIn } from '@/modules/payments/receipts.service'
import { lockForMoney } from '@/modules/sales/seam'
import { accountInScope } from './access'
import { STATEMENT_TARGET } from './commit'
import { lineMoved, lineReceiptDay } from './dating'
import { coversOf, dueOn } from './due'
import {
  assertLineOpen,
  assertReceiptable,
  type LineRow,
  lineDigest,
  lineInScope,
  lockLine,
} from './line'
import { receiptsFor } from './propose'

// A receipt from a statement line (Finance slice 14 plan §2 rules 6–8; decision 0094): a normal
// receipt through `recordReceiptIn` (allocation oldest due first, beyond the balance as credit on
// the sale, the AML cash hold, the number, the posting: Dr the bank account, as any receipt into
// it), into the line's account for the line's amount, `bank_reference` the line's reference,
// recorded by the person who confirmed or matched it, with the snapshot naming the statement. One
// transaction in the lock order company posting lock (shared) → project → buyer KEY SHARE (and
// the buyer's cash lock for a cash deposit) → sale FOR UPDATE → the line FOR UPDATE → books →
// chart. recordReceiptIn takes the same locks again, which are no-ops by then. The line is its
// own idempotency: the same submit again (the same person, sale and allocation, the receipt not
// reversed) answers the receipt it made; anything else finds it matched and is refused.

export type LineReceipt = {
  receiptId: string
  number: string
  held: boolean
  emailReceipt: boolean
  emailTo: string | null
  replayed: boolean
}

/** What the caller confirmed: the allocation digest it saw, or Confirm's "still exact". */
export type Confirmed = { allocation: string } | { exact: { digest: string } }

async function buyerEmail(tx: DbOrTx, organizationId: string, contactId: string) {
  const [c] = await tx
    .select({ email: contacts.email })
    .from(contacts)
    .where(and(eq(contacts.organizationId, organizationId), eq(contacts.id, contactId)))
  return c?.email ? maskEmail(c.email.toLowerCase()) : null
}

/**
 * A cash deposit is recorded as Cash, so the AML cash limits apply (owner §13 Q4); money into a
 * foreign-currency account is a foreign transfer, as Record receipt names it.
 */
export function methodOf(
  line: Pick<LineRow, 'narration' | 'currency'>,
): 'cash' | 'foreign_transfer' | 'bank_transfer' {
  if (looksLikeCash(line.narration)) return 'cash'
  return line.currency === 'NGN' ? 'bank_transfer' : 'foreign_transfer'
}

/** The sale to match to: in scope (NOT_FOUND otherwise) and in the line's company. */
export async function saleForLine(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  line: Pick<LineRow, 'entityId'>,
  subscriptionId: string,
): Promise<MoneySubscription> {
  const sale = await subscriptionInScope(tx, ctx, subscriptionId)
  // Another company's sale is as unreachable from this line as another organization's (plan §9).
  if (sale.entityId !== line.entityId) throw notFound()
  return sale
}

/** The line's sale, in the line's currency, taking money. */
export function assertSaleFits(line: Pick<LineRow, 'currency'>, s: MoneySubscription): void {
  assertTakesMoney(s)
  if (s.currency !== line.currency) {
    throw conflict(
      'wrong_currency',
      `${subscriptionRef(s.number)} is in ${s.currency}. This account is in ${line.currency}.`,
    )
  }
}

/** What Match would write: the day, the allocation, the method and the moved words. */
export async function lineReceiptPlan(
  tx: DbOrTx,
  organizationId: string,
  line: LineRow,
  s: MoneySubscription,
  books: Books | null,
  account: string,
  today: string,
): Promise<{ receivedOn: string; allocation: Allocation; movedWords: string | null }> {
  const receivedOn = lineReceiptDay(books, line.lineOn, s.subscribedOn)
  const rows = await scheduleOf(tx, organizationId, s.id, today)
  const allocation = allocate(allocatable(rows), line.amount)
  return {
    receivedOn,
    allocation,
    movedWords: lineMoved(books, account, line.lineOn, receivedOn, s.subscribedOn),
  }
}

function replayOf(line: LineRow, ctx: ServiceContext, digest: string | null): string | null {
  const same =
    line.match === 'receipt_recorded' &&
    line.matchedByUserId === ctx.user.id &&
    line.receiptId !== null &&
    line.receiptStatus !== 'reversed' &&
    (digest === null || line.matchedDigest === digest)
  return same ? line.receiptId : null
}

/** Confirm's re-check under the lock: still the proposal the page read, and still exact. */
function assertStillExact(
  line: LineRow,
  s: MoneySubscription,
  rows: Parameters<typeof dueOn>[0],
  digest: string,
) {
  const still =
    line.proposal === 'exact' &&
    lineDigest(line) === digest &&
    line.proposedSubscriptionId === s.id &&
    line.currency === 'NGN' &&
    methodOf(line) === 'bank_transfer' &&
    coversOf(dueOn(rows, line.lineOn), line.amount) !== null
  if (!still) throw conflict('stale', STATEMENT_MESSAGES.changed)
}

type Recorded = { id: string; number: number | null; received_on: string }

/**
 * Under the sale's lock, nothing already records this money: Confirm skips a line that a receipt
 * typed by hand after the import may explain (rule 1 again: "RCT-0050 may be this line"), and
 * both refuse a line whose reference and amount a receipt within the duplicate window already
 * has, pointing at Link (owner: the line path never records over a possible duplicate).
 */
async function assertNotRecorded(
  tx: DbOrTx,
  organizationId: string,
  line: LineRow,
  confirming: boolean,
): Promise<void> {
  // Match is the person's own choice, and two buyers often pay the same instalment on one day:
  // only Confirm skips a line a receipt of the same amount may explain.
  const near = confirming
    ? (await receiptsFor(tx, organizationId, [line.id])).get(line.id)?.[0]
    : undefined
  const same = near
    ? null
    : line.reference
      ? (
          await tx.execute<Recorded>(sql`
            select r.id, r.number, r.received_on::text as received_on from receipts r
            where r.organization_id = ${organizationId} and r.entity_id = ${line.entityId}
              and lower(regexp_replace(r.bank_reference, '\\s', '', 'g'))
                = ${referenceKey(line.reference)}
              and r.amount = ${line.amount} and r.status <> 'reversed'
              and r.received_on between ${line.lineOn}::date - ${DUPLICATE_WINDOW_DAYS}::int
                and ${line.lineOn}::date + ${DUPLICATE_WINDOW_DAYS}::int
            order by r.received_on desc limit 1`)
        ).rows[0]
      : undefined
  const found = near
    ? await tx
        .execute<Recorded>(sql`select id, number, received_on::text as received_on from receipts
          where organization_id = ${organizationId} and id = ${near.id}`)
        .then((r) => r.rows[0])
    : same
  if (!found) return
  const number = receiptRef(found.number ?? 0)
  if (confirming) throw conflict('stale', STATEMENT_MESSAGES.may_be_recorded(number))
  throw conflict('possible_duplicate_receipt', STATEMENT_MESSAGES.duplicate_link(number), {
    receipt: { id: found.id, number, receivedOn: found.received_on },
  } satisfies PossibleDuplicateData)
}

export async function writeLineReceipt(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: {
    lineId: string
    subscriptionId: string
    fx: ReceiptFx | null
    confirmed: Confirmed
    emailReceipt?: boolean
  },
  today: string,
): Promise<LineReceipt> {
  // Scope first (NOT_FOUND outside it), unlocked; then the locks in order.
  const seen = await lineInScope(tx, ctx, input.lineId)
  const account = await accountInScope(tx, ctx, seen.collectionAccountId)
  const before = await saleForLine(tx, ctx, seen, input.subscriptionId)
  const method = methodOf(seen)
  await holdBooks(tx, ctx.organizationId, before.entityId, before.projectId)
  await lockBuyerKey(tx, ctx.organizationId, before.contactId)
  if (method === 'cash') await lockBuyerCash(tx, ctx.organizationId, before.contactId)
  const seam = { organizationId: ctx.organizationId, actor: actorOf(ctx) }
  await lockForMoney(tx, seam, [before.id])
  const line = await lockLine(tx, ctx, input.lineId)
  const expected = 'allocation' in input.confirmed ? input.confirmed.allocation : null
  const replayed = replayOf(line, ctx, expected)
  if (replayed && line.receiptNumber !== null) {
    return {
      receiptId: replayed,
      number: receiptRef(line.receiptNumber),
      held: line.receiptStatus === 'held',
      emailReceipt: false,
      emailTo: await buyerEmail(tx, ctx.organizationId, before.contactId),
      replayed: true,
    }
  }
  assertLineOpen(line)
  assertReceiptable(line)
  await assertNotRecorded(tx, ctx.organizationId, line, 'exact' in input.confirmed)
  const s = await subscriptionNow(tx, ctx.organizationId, before.id)
  assertSaleFits(line, s)
  const books = await readBooks(tx, ctx.organizationId, line.entityId)
  const plan = await lineReceiptPlan(tx, ctx.organizationId, line, s, books, account.label, today)
  const digest = allocationDigest(plan.allocation)
  if ('exact' in input.confirmed) {
    const rows = allocatable(await scheduleOf(tx, ctx.organizationId, s.id, today))
    assertStillExact(line, s, rows, input.confirmed.exact.digest)
  } else if (digest !== input.confirmed.allocation) {
    throw conflict(
      'allocation_changed',
      `${subscriptionRef(s.number)} changed since you looked. Check the allocation again.`,
    )
  }
  const receipt: RecordReceiptParsed = {
    subscriptionId: s.id,
    amount: line.amount,
    currency: line.currency,
    receivedOn: plan.receivedOn,
    method,
    collectionAccountId: line.collectionAccountId,
    bankReference: line.reference ? line.reference.slice(0, BANK_REFERENCE_MAX) : null,
    note: null,
    fx: input.fx,
    expectedAllocation: digest,
    duplicateOf: null,
    emailReceipt: input.emailReceipt ?? true,
    requestKey: null,
  }
  const core = await recordReceiptIn(tx, ctx, receipt, today, {
    statementLine: { account: account.label, lineOn: line.lineOn },
    // The AML cash limits count the day the cash reached the bank, not the day it's dated.
    cashOn: line.lineOn,
  })
  await tx.execute(sql`update bank_statement_lines set match = 'receipt_recorded',
      receipt_id = ${core.receiptId}, posted_on = ${plan.receivedOn}::date,
      matched_by_user_id = ${ctx.user.id}, matched_at = now(), matched_digest = ${digest},
      updated_at = now()
    where organization_id = ${ctx.organizationId} and id = ${line.id} and match is null`)
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.bank_statement.line_matched',
    actor: actorOf(ctx),
    target: { type: STATEMENT_TARGET, id: line.statementId, label: account.label },
    after: {
      receipt: core.number,
      sale: subscriptionRef(s.number),
      amount: moneyText(line.amount, line.currency),
      day: dueDateText(line.lineOn),
    },
    // Ids and amounts only: never the narration or an account number (NDPA).
    metadata: {
      lineId: line.id,
      entityId: line.entityId,
      collectionAccountId: line.collectionAccountId,
      subscriptionId: s.id,
      receiptId: core.receiptId,
      match: 'receipt_recorded',
      proposal: line.proposal,
      amount: line.amount,
      currency: line.currency,
      lineOn: line.lineOn,
      receivedOn: plan.receivedOn,
      method,
    },
  })
  return {
    receiptId: core.receiptId,
    number: core.number,
    held: core.held,
    emailReceipt: core.emailReceipt,
    emailTo: await buyerEmail(tx, ctx.organizationId, s.contactId),
    replayed: false,
  }
}
