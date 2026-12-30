import {
  accountTail,
  BILL_DATE_IN_FUTURE_MESSAGE,
  type BillPaymentWhtLine,
  type BillPayPreview,
  type BillPayStart,
  billBooksNotStartedMessage,
  billNotPayableMessage,
  type billPayPreviewInput,
  billPayStaleMessage,
  billPayVoidMessage,
  billPayVoidPendingMessage,
  Decimal,
  overOutstandingMessage,
  type PayRefusal,
  paidBeforeBillMessage,
  toMoneyString,
  whtAuthorityLabel,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { notFound } from '@/lib/errors'
import {
  type Books,
  bankBalances,
  booksClosedError,
  closedFor,
  firstOpenDay,
  readBooks,
} from '@/modules/ledger/seam'
import { BILL_TARGET, BILL_VOID_ACTION } from './approvals-keys'
import { type PayBill, readPayBill } from './pay-facts'
import { type Worked, type WorkedLine, whtForBill } from './wht'

// The Record payment sheet's reads (Finance slice 9 plan §5 "Start and preview"): what it opens
// with, and what `pay` would write for an amount and a day, worked out by the same engine. Read
// without locks: `pay` checks everything again under its own. Refusals come back as data, in the
// words `pay` would throw.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

/** BAD_REQUEST for a day the person picked; CONFLICT for everything else. */
export const BAD_REQUEST_REASONS = new Set(['date_in_future', 'paid_before_bill'])

/** The bill's pending void request, read without a lock (the sheet's words only). */
async function voidWaiting(tx: DbOrTx, organizationId: string, billId: string) {
  const result = await tx.execute<{ id: string }>(sql`
    select id from approval_requests
    where organization_id = ${organizationId} and action_key = ${BILL_VOID_ACTION}
      and subject_type = ${BILL_TARGET} and subject_id = ${billId} and status = 'pending'
    limit 1`)
  return result.rows[0]?.id ?? null
}

/** Why the bill can't be paid at all (rules 1 and 2), or null. */
export function blockedOf(
  bill: PayBill,
  books: Books | null,
  voidId: string | null,
): PayRefusal | null {
  if (bill.status === 'void')
    return { reason: 'bill_void', message: billPayVoidMessage(bill.number) }
  if (bill.status !== 'approved' && bill.status !== 'part_paid') {
    return { reason: 'bill_not_payable', message: billNotPayableMessage(bill.number, bill.status) }
  }
  if (voidId) return { reason: 'void_pending', message: billPayVoidPendingMessage(bill.number) }
  if (!books?.startedAt) {
    return { reason: 'books_not_started', message: billBooksNotStartedMessage(bill.companyName) }
  }
  return null
}

/** Rules 3, 4 and 12 for an amount and a day: the first refusal, or null. */
export function dayAndAmountProblem(
  bill: PayBill,
  books: Books | null,
  p: { version: number; settle: string; paidOn: string },
  today: string,
): PayRefusal | null {
  if (bill.version !== p.version) {
    return { reason: 'stale', message: billPayStaleMessage(bill.number) }
  }
  const left = new Decimal(bill.total).minus(bill.paid)
  if (new Decimal(p.settle).gt(left)) {
    const message = overOutstandingMessage(toMoneyString(left), bill.number)
    return { reason: 'over_outstanding', message }
  }
  if (p.paidOn > today) return { reason: 'date_in_future', message: BILL_DATE_IN_FUTURE_MESSAGE }
  if (p.paidOn < bill.billDate) {
    return {
      reason: 'paid_before_bill',
      message: paidBeforeBillMessage(bill.billDate, bill.number),
    }
  }
  const closed = closedFor(books, p.paidOn)
  if (books && closed) {
    const e = booksClosedError(books, closed, p.paidOn)
    return { reason: closed, message: e.message }
  }
  return null
}

/** A worked or stored line as the sheet and the bill page show it. */
export function shownLine(l: WorkedLine): BillPaymentWhtLine {
  // "Doubled" is the no-TIN rule's 2 only; any other multiplier shows in the rate itself.
  const doubled = l.exemption === null && new Decimal(l.multiplier).eq(2)
  return {
    position: l.position,
    description: l.description,
    category: l.category,
    base: l.base,
    rate:
      l.rate === null || l.exemption !== null
        ? null
        : new Decimal(l.rate).times(l.multiplier).toFixed(4),
    doubled,
    amount: l.amount,
    authority: l.authority
      ? {
          kind: l.authority,
          state: l.authorityState,
          label: whtAuthorityLabel(l.authority, l.authorityState),
        }
      : null,
    exemption: l.exemption,
  }
}

export function previewOf(w: Worked, refusal: PayRefusal | null): BillPayPreview {
  return {
    settle: w.settle,
    settlesRest: w.settlesRest,
    wht: w.wht,
    bank: w.bank,
    lines: w.lines.map(shownLine),
    notes: w.notes,
    verified: w.verified,
    refusal: refusal ?? w.refusal,
  }
}

export async function accountsOf(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  today: string,
) {
  // Banks only: a gateway never pays a bill or a remittance (the remittance sheet reads this).
  const result = await tx.execute<{ id: string; bank_name: string; account_number: string }>(sql`
    select id, bank_name, account_number from collection_accounts
    where organization_id = ${organizationId} and entity_id = ${entityId} and currency = 'NGN'
      and kind = 'bank' and archived_at is null
    order by bank_name, account_number
    limit 50`)
  const ids = result.rows.map((r) => r.id)
  const balances = ids.length
    ? await bankBalances(tx, { organizationId, entityIds: [entityId], on: today, ids })
    : []
  return result.rows.map((r) => {
    const b = balances.find((x) => x.collectionAccountId === r.id)
    return {
      id: r.id,
      label: `${r.bank_name} ${accountTail(r.account_number)}`,
      balance: b ? toMoneyString(b.ngn) : null,
    }
  })
}

/** `bills.payStart`. NOT_FOUND outside the organization or the caller's companies. */
export async function payStart(ctx: Ctx, billId: string, today: string): Promise<BillPayStart> {
  const tx = ctx.db
  const bill = await readPayBill(tx, ctx, billId)
  if (!bill) throw notFound()
  const books = await readBooks(tx, ctx.organizationId, bill.entityId, { lock: false })
  const voidId = await voidWaiting(tx, ctx.organizationId, bill.id)
  const todayClosed = closedFor(books, today)
  const blocked =
    blockedOf(bill, books, voidId) ??
    (books && todayClosed
      ? { reason: todayClosed, message: booksClosedError(books, todayClosed, today).message }
      : null)
  return {
    billId: bill.id,
    number: bill.number,
    version: bill.version,
    vendor: { id: bill.vendorId, name: bill.vendorName },
    companyName: bill.companyName,
    total: bill.total,
    paid: toMoneyString(bill.paid),
    outstanding: toMoneyString(new Decimal(bill.total).minus(bill.paid)),
    billDate: bill.billDate,
    today,
    firstOpenDay: books ? firstOpenDay(books, bill.billDate) : bill.billDate,
    accounts: await accountsOf(tx, ctx.organizationId, bill.entityId, today),
    blocked: blocked && {
      ...blocked,
      requestId: blocked.reason === 'void_pending' ? voidId : null,
    },
  }
}

/** `bills.payPreview`: what `pay` would write. NOT_FOUND as payStart. */
export async function payPreview(
  ctx: Ctx,
  input: z.output<typeof billPayPreviewInput>,
  today: string,
): Promise<BillPayPreview> {
  const tx = ctx.db
  const bill = await readPayBill(tx, ctx, input.billId)
  if (!bill) throw notFound()
  const books = await readBooks(tx, ctx.organizationId, bill.entityId, { lock: false })
  const voidId = await voidWaiting(tx, ctx.organizationId, bill.id)
  const refusal = blockedOf(bill, books, voidId) ?? dayAndAmountProblem(bill, books, input, today)
  const worked = await whtForBill(tx, ctx.organizationId, bill, input)
  if (!worked) throw notFound()
  return previewOf(worked, refusal)
}
