import {
  type BadRequestReason,
  badRequestReason,
  billPaidNotice,
  billPartPaidNotice,
  type ConflictReason,
  conflictReason,
  Decimal,
  type NigerianState,
  PAYMENT_KEY_REUSED_MESSAGE,
  type PayBillOutput,
  type PayRefusal,
  payAccountUnavailableMessage,
  type payBillInput,
  periodOf,
  replayedReversedNotice,
  whtAuthorityLabel,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { billPayments, billPaymentWht, vendorBills } from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { companyInScope, holdBooks, post, readBooks } from '@/modules/ledger/seam'
import { lockOrganization } from '@/modules/organization/organization.service'
import { whtDueOn } from '@/platform/wht-due'
import { BILL_TARGET } from './approvals-keys'
import { type PayBill, readPayBill, readPayee } from './pay-facts'
import { BAD_REQUEST_REASONS, blockedOf, dayAndAmountProblem } from './pay-read'
import { readBill } from './read'
import { isLive } from './scope'
import { voidWaitingFor } from './seam'
import { type Worked, whtForBill } from './wht'

// Record payment (Finance slice 9 plan §5 "Record payment"; decisions 0062, 0082 and 0083): what
// the bank paid a vendor on one bill, in full or in part, with WHT kept back per line at the rule
// on the paid-on day, and its entry posted in the same transaction. No second approval: the
// bill's approval is the control (spec Q8). Lock order, as bills.void (0082): the organization →
// the bill's pending void request → the company's posting lock (shared) and the books FOR SHARE →
// the company and vendor (advisory: the month's small-payer sum) → the bill FOR UPDATE → the
// vendor's contact and profile FOR SHARE → the account FOR KEY SHARE. Then everything is checked
// again, and 0111 checks it once more at commit.

type Input = z.output<typeof payBillInput>

const isBadRequest = (r: PayRefusal['reason']): r is BadRequestReason =>
  BAD_REQUEST_REASONS.has(r) && badRequestReason.safeParse(r).success
const isConflict = (r: PayRefusal['reason']): r is ConflictReason =>
  conflictReason.safeParse(r).success

/** A refusal as data (shared with the sheet) thrown with its code: a day picked is BAD_REQUEST. */
function refused(r: PayRefusal): never {
  if (isBadRequest(r.reason)) throw badRequest(r.reason, r.message, { field: 'date' })
  if (isConflict(r.reason)) throw conflict(r.reason, r.message)
  throw new Error(`a payment refusal with no code: ${r.reason}`)
}

/** The same key again: the payment it recorded, or `request_key_reused` for anything else. */
async function repeatOf(tx: DbOrTx, organizationId: string, input: Input) {
  const [p] = await tx
    .select()
    .from(billPayments)
    .where(
      and(
        eq(billPayments.organizationId, organizationId),
        eq(billPayments.requestKey, input.requestKey),
      ),
    )
  if (!p) return null
  const same =
    p.billId === input.billId &&
    new Decimal(p.settled).eq(input.settle) &&
    p.paidOn === input.paidOn &&
    p.collectionAccountId === input.collectionAccountId
  if (!same) throw conflict('request_key_reused', PAYMENT_KEY_REUSED_MESSAGE)
  return p
}

/**
 * An NGN bank account of the bill's company, live, FOR KEY SHARE; `account_unavailable` else. A
 * gateway (Paystack's balance, slice 11) never pays a bill (0119's `bill_payments_payable` too).
 */
async function accountFor(tx: DbOrTx, organizationId: string, bill: PayBill, id: string) {
  const result = await tx.execute<{ id: string }>(sql`
    select id from collection_accounts
    where organization_id = ${organizationId} and id = ${id} and entity_id = ${bill.entityId}
      and currency = 'NGN' and kind = 'bank' and archived_at is null
    for key share`)
  if (!result.rows[0]) {
    throw conflict('account_unavailable', payAccountUnavailableMessage(bill.companyName))
  }
}

/**
 * The toast, from what was stored: the same words for a repeat of the key. With Taxes (Finance
 * slice 10) it names the period's due date from the rule; no rule leaves the date out, never
 * refuses a payment.
 */
async function noticeFor(tx: DbOrTx, organizationId: string, paymentId: string, taxes: boolean) {
  const result = await tx.execute<{
    number: string
    paid_on: string
    settles_rest: boolean
    wht: string
    left: string
    reversed_on: string | null
    authority: 'nrs' | 'state' | null
    state: NigerianState | null
  }>(sql`
    select b.number, p.paid_on::text, p.settles_rest, p.wht_amount::text as wht,
      (b.total - coalesce((select sum(x.settled) from bill_payments x
        where x.organization_id = p.organization_id and x.bill_id = p.bill_id
          and x.id <= p.id and ${isLive('x.id')}), 0))::text as left,
      (select r.reversed_on::text from bill_payment_reversals r
        where r.organization_id = p.organization_id and r.payment_id = p.id) as reversed_on,
      w.authority::text as authority, w.authority_state as state
    from bill_payments p
    join vendor_bills b on b.organization_id = p.organization_id and b.id = p.bill_id
    left join bill_payment_wht w on w.organization_id = p.organization_id
      and w.payment_id = p.id and w.amount > 0
    where p.organization_id = ${organizationId} and p.id = ${paymentId}
    order by w.position`)
  const first = result.rows[0]
  if (!first) throw notFound()
  // The key sent again after the payment's reversal (decision 0084): say so, never "paid".
  if (first.reversed_on) return replayedReversedNotice(first.number, first.reversed_on)
  if (!first.settles_rest) return billPartPaidNotice(first.number, first.left)
  const by = [
    ...new Set(
      result.rows.flatMap((r) => (r.authority ? [whtAuthorityLabel(r.authority, r.state)] : [])),
    ),
  ]
  const authority = result.rows.find((r) => r.authority)?.authority
  const due =
    taxes && authority ? (await whtDueOn(tx, authority, periodOf(first.paid_on))).dueOn : null
  return billPaidNotice(first.number, first.wht, by, due)
}

async function write(tx: DbOrTx, ctx: ServiceContext, bill: PayBill, input: Input, w: Worked) {
  const org = ctx.organizationId
  const [made] = await tx
    .insert(billPayments)
    .values({
      organizationId: org,
      entityId: bill.entityId,
      billId: bill.id,
      vendorId: bill.vendorId,
      paidOn: input.paidOn,
      collectionAccountId: input.collectionAccountId,
      bankReference: input.bankReference ?? null,
      note: input.note || null,
      settled: w.settle,
      whtAmount: w.wht,
      bankAmount: w.bank,
      settlesRest: w.settlesRest,
      payeeKind: w.payee.kind,
      payeeResident: w.payee.resident,
      payeeState: w.payee.state,
      payeeHasTaxId: w.payee.hasTaxId,
      payeeTaxIdLast4: w.payee.last4,
      payeeSmallDeclared: w.payee.smallDeclared,
      payerSmallCompany: w.payerSmall,
      monthBefore: w.monthBefore,
      smallLimitRuleId: w.payerSmall ? w.smallLimitRuleId : null,
      requestKey: input.requestKey,
      recordedByUserId: ctx.user.id,
    })
    .returning({ id: billPayments.id })
  if (!made) throw new Error('the payment was not written')
  await tx.insert(billPaymentWht).values(
    w.lines.map((l) => ({
      organizationId: org,
      entityId: bill.entityId,
      paymentId: made.id,
      billId: bill.id,
      billLineId: l.billLineId,
      position: l.position,
      category: l.category,
      ruleId: l.ruleId,
      rate: l.rate,
      multiplierRuleId: l.multiplierRuleId,
      multiplier: l.multiplier,
      lineAmount: l.lineAmount,
      base: l.base,
      amount: l.amount,
      authority: l.authority,
      authorityState: l.authorityState,
      exemption: l.exemption,
    })),
  )
  await tx
    .update(vendorBills)
    .set({
      status: w.settlesRest ? 'paid' : 'part_paid',
      version: sql`${vendorBills.version} + 1`,
      updatedByUserId: ctx.user.id,
      updatedAt: sql`now()`,
    })
    .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, bill.id)))
  return made.id
}

/** `bills.pay`. See the contract for its refusals. */
export async function payBill(
  ctx: ServiceContext,
  input: Input,
  today: string,
): Promise<PayBillOutput> {
  const org = ctx.organizationId
  const taxes = ctx.features.has('finance.tax')
  return ctx.db.transaction(async (tx) => {
    const repeat = async (p: { billId: string; id: string }) => ({
      bill: await readBill(tx, ctx, p.billId, today),
      paymentId: p.id,
      notice: await noticeFor(tx, org, p.id, taxes),
    })
    const again = await repeatOf(tx, org, input)
    if (again) return repeat(again)
    const head = await readPayBill(tx, ctx, input.billId)
    if (!head) throw notFound()
    await companyInScope(tx, ctx, head.entityId)
    await lockOrganization(tx, org)
    const voidId = await voidWaitingFor(tx, org, head.id)
    await holdBooks(tx, org, head.entityId)
    const books = await readBooks(tx, org, head.entityId)
    const pair = `bill-pay:${org}:${head.entityId}:${head.vendorId}`
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${pair}::text, 0))`)
    const bill = await readPayBill(tx, ctx, head.id, true)
    if (!bill) throw notFound()
    // The same key sent twice at once: the second waited on the locks above for the first.
    const raced = await repeatOf(tx, org, input)
    if (raced) return repeat(raced)
    await readPayee(tx, org, bill.vendorId, input.paidOn, true)
    const problem = blockedOf(bill, books, voidId) ?? dayAndAmountProblem(bill, books, input, today)
    if (problem) refused(problem)
    await accountFor(tx, org, bill, input.collectionAccountId)
    const worked = await whtForBill(tx, org, bill, input)
    if (!worked) throw notFound()
    if (worked.refusal) refused(worked.refusal)
    const paymentId = await write(tx, ctx, bill, input, worked)
    const posted = await post(
      tx,
      { organizationId: org, ...actorOf(ctx) },
      {
        source: 'bill_payment',
        id: paymentId,
        event: 'paid',
      },
    )
    if (posted.outcome !== 'posted') throw new Error(`a bill payment posted ${posted.outcome}`)
    const exemptions = [...new Set(worked.lines.flatMap((l) => (l.exemption ? [l.exemption] : [])))]
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.bill_payment.recorded',
      actor: actorOf(ctx),
      target: { type: BILL_TARGET, id: bill.id, label: bill.number },
      before: { status: bill.status, version: bill.version },
      after: { status: worked.settlesRest ? 'paid' : 'part_paid', version: bill.version + 1 },
      metadata: {
        entityId: bill.entityId,
        vendorId: bill.vendorId,
        paymentId,
        entryId: posted.entryId,
        paidOn: input.paidOn,
        settled: worked.settle,
        wht: worked.wht,
        bank: worked.bank,
        collectionAccountId: input.collectionAccountId,
        ruleIds: [...new Set(worked.lines.flatMap((l) => (l.ruleId ? [l.ruleId] : [])))],
        smallLimitRuleId: worked.smallLimitRuleId,
        exemptions,
      },
    })
    return {
      bill: await readBill(tx, ctx, bill.id, today),
      paymentId,
      notice: await noticeFor(tx, org, paymentId, taxes),
    }
  })
}
