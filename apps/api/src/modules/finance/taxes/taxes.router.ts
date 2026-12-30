import { lagosTodayIso } from '@vento/shared'
import { requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { member } from '@/orpc'
import { periodPayments } from './period-payments'
import { readTaxesMonth } from './periods'
import { recordRemittance } from './remit'
import { remitStart } from './remit-read'

// Taxes (Finance slice 10 plan §5 "Router", §6), on the `finance.tax` feature (the contract's gate
// answers NOT_FOUND without it). Finance view reads; Finance create records a remittance (it
// records what the bank already paid: no approval, spec Q8). Reads 120 a minute, writes 30.

const view = requirePermission('finance', 'view', 'see taxes')
const record = requirePermission('finance', 'create', 'record WHT remittances')
const readLimit = userRateLimit('finance.taxes.read', 120)
const writeLimit = userRateLimit('finance.taxes.write', 30)
const today = () => lagosTodayIso()

export const taxesRouter = {
  month: member.finance.taxes.month
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => readTaxesMonth(serviceContext(context), input, today())),
  payments: member.finance.taxes.payments
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => periodPayments(serviceContext(context), input)),
  remitStart: member.finance.taxes.remitStart
    .use(record)
    .use(readLimit)
    .handler(({ context, input }) => remitStart(serviceContext(context), input, today())),
  remit: member.finance.taxes.remit
    .use(record)
    .use(writeLimit)
    .handler(({ context, input }) => recordRemittance(serviceContext(context), input, today())),
}
