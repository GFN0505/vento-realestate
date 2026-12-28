import { lagosTodayIso } from '@vento/shared'
import { requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { notFound } from '@/lib/errors'
import { member } from '@/orpc'
import { createBill, updateBill } from './draft'
import { readBillDraft } from './draft-read'
import { listBills } from './list'
import { readBill } from './read'
import { readUnbilled } from './unbilled'
import { readVendorTax, updateVendorTax } from './vendor-tax'

// Vendor bills and vendor tax details (Finance slice 8 plan §5 "Router", §6), on the
// `finance.vendor_bills` feature (the contract's gate answers NOT_FOUND without it). Finance view
// reads; create records and changes drafts; edit voids and changes vendor tax details. Reads 120
// a minute, writes 30.

const view = requirePermission('finance', 'view', 'see bills')
const record = requirePermission('finance', 'create', 'record bills')
const change = requirePermission('finance', 'edit', 'change bills and vendor tax details')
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
  // TODO(slice 8 PR 2): send for approval and void. Guarded as they will be; nothing yet.
  send: member.finance.bills.send
    .use(record)
    .use(writeLimit)
    .handler(() => {
      throw notFound()
    }),
  void: member.finance.bills.void
    .use(change)
    .use(writeLimit)
    .handler(() => {
      throw notFound()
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
