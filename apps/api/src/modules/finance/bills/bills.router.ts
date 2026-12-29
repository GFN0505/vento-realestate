import { lagosTodayIso } from '@vento/shared'
import { requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { sendAll } from '@/email/mailer'
import { member } from '@/orpc'
import { createBill, updateBill } from './draft'
import { readBillDraft } from './draft-read'
import { billInvoiceLink } from './invoice-link'
import { listBills } from './list'
import { payBill } from './pay'
import { payPreview, payStart } from './pay-read'
import { readBill } from './read'
import { reversePayment } from './reverse-payment'
import { sendBill } from './send'
import { readUnbilled } from './unbilled'
import { readVendorTax, updateVendorTax } from './vendor-tax'
import { voidBill } from './void'

// Vendor bills and vendor tax details (Finance slice 8 plan §5 "Router", §6), on the
// `finance.vendor_bills` feature (the contract's gate answers NOT_FOUND without it). Finance view
// reads; create records and changes drafts; edit voids (an approved bill's through approval) and
// changes vendor tax details; create pays an approved bill (slice 9). Reads 120
// a minute, writes 30.

const view = requirePermission('finance', 'view', 'see bills')
const record = requirePermission('finance', 'create', 'record bills')
const pay = requirePermission('finance', 'create', 'pay bills')
const change = requirePermission('finance', 'edit', 'change bills and vendor tax details')
const reverse = requirePermission('finance', 'edit', 'reverse bill payments')
const readLimit = userRateLimit('finance.bills.read', 120)
const writeLimit = userRateLimit('finance.bills.write', 30)
const today = () => lagosTodayIso()

export const billsRouter = {
  list: member.finance.bills.list
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => listBills(serviceContext(context), input, today())),
  get: member.finance.bills.get
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => {
      const ctx = serviceContext(context)
      return readBill(ctx.db, ctx, input.id, today())
    }),
  draft: member.finance.bills.draft
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => readBillDraft(serviceContext(context), input, today())),
  unbilled: member.finance.bills.unbilled
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => readUnbilled(serviceContext(context), input)),
  create: member.finance.bills.create
    .use(record)
    .use(writeLimit)
    .handler(({ context, input }) => createBill(serviceContext(context), input)),
  update: member.finance.bills.update
    .use(record)
    .use(writeLimit)
    .handler(({ context, input }) => updateBill(serviceContext(context), input)),
  // The approvers' emails after the transaction commits: a mail failure never undoes the send.
  send: member.finance.bills.send
    .use(record)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const sent = await sendBill(serviceContext(context), input)
      await sendAll(context.mailer, sent.emails)
      return { bill: sent.bill, notice: sent.notice }
    }),
  // An approved bill's void goes for approval: its approvers' emails after the commit.
  void: member.finance.bills.void
    .use(change)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const out = await voidBill(serviceContext(context), input)
      await sendAll(context.mailer, out.emails)
      return { bill: out.bill, notice: out.notice }
    }),
  invoiceLink: member.finance.bills.invoiceLink
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => billInvoiceLink(serviceContext(context), input.id)),
  // Finance slice 9: paying an approved bill (create, like recording it; no second approval).
  payStart: member.finance.bills.payStart
    .use(pay)
    .use(readLimit)
    .handler(({ context, input }) => payStart(serviceContext(context), input.billId, today())),
  payPreview: member.finance.bills.payPreview
    .use(pay)
    .use(readLimit)
    .handler(({ context, input }) => payPreview(serviceContext(context), input, today())),
  pay: member.finance.bills.pay
    .use(pay)
    .use(writeLimit)
    .handler(({ context, input }) => payBill(serviceContext(context), input, today())),
  // Decision 0084: a payment's reversal goes for approval; its approvers' emails after the commit.
  reversePayment: member.finance.bills.reversePayment
    .use(reverse)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const out = await reversePayment(serviceContext(context), input)
      await sendAll(context.mailer, out.emails)
      return { bill: out.bill, notice: out.notice }
    }),
}

export const vendorTaxRouter = {
  get: member.finance.vendorTax.get
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) =>
      readVendorTax(serviceContext(context), input.vendorId, today()),
    ),
  update: member.finance.vendorTax.update
    .use(change)
    .use(writeLimit)
    .handler(({ context, input }) => updateVendorTax(serviceContext(context), input, today())),
}
