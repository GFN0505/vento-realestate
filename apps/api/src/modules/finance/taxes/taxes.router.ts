import { lagosTodayIso } from '@vento/shared'
import { requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { sendAll } from '@/email/mailer'
import { member } from '@/orpc'
import { creditNotePdfLink } from './credit-note-delivery'
import { drainAfterCommit, emailCreditNotes } from './credit-note-send'
import { listCreditNotes } from './credit-notes-read'
import { periodPayments } from './period-payments'
import { readTaxesMonth } from './periods'
import { recordRemittance } from './remit'
import { remitStart } from './remit-read'
import { reverseRemittance } from './reverse-remittance'
import { exportSchedule } from './schedule-export'

// Taxes (Finance slice 10 plan §5 "Router", §6), on the `finance.tax` feature (the contract's gate
// answers NOT_FOUND without it). Finance view reads; Finance create records a remittance (it
// records what the bank already paid: no approval, spec Q8) and emails credit notes; the email
// goes after commit (decision 0064); Finance export takes the schedule as CSV; Finance edit asks
// to reverse a remittance (decision 0086), its approvers emailed after commit. Reads 120 a minute,
// writes 30, exports 10.

const view = requirePermission('finance', 'view', 'see taxes')
const record = requirePermission('finance', 'create', 'record WHT remittances')
const email = requirePermission('finance', 'create', 'email WHT credit notes')
const exporting = requirePermission('finance', 'export', 'export the WHT schedule')
const reverse = requirePermission('finance', 'edit', 'reverse WHT remittances')
const exportLimit = userRateLimit('finance.taxes.export', 10)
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
  creditNotes: member.finance.taxes.creditNotes
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => listCreditNotes(serviceContext(context), input)),
  creditNoteDownload: member.finance.taxes.creditNoteDownload
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => creditNotePdfLink(serviceContext(context), input.id)),
  emailCreditNotes: member.finance.taxes.emailCreditNotes
    .use(email)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const ctx = serviceContext(context)
      const out = await emailCreditNotes(ctx, input)
      // Committed: the vendors' emails go now, after the answer; the cron sends what's left.
      if (out.queued) {
        drainAfterCommit(
          { db: context.db, storage: context.storage, mailer: context.mailer },
          ctx.organizationId,
          input.remittanceId,
        )
      }
      return out
    }),
  exportSchedule: member.finance.taxes.exportSchedule
    .use(exporting)
    .use(exportLimit)
    .handler(({ context, input }) => exportSchedule(serviceContext(context), input, today())),
  reverseRemittance: member.finance.taxes.reverseRemittance
    .use(reverse)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const out = await reverseRemittance(serviceContext(context), input)
      await sendAll(context.mailer, out.emails)
      return { notice: out.notice }
    }),
}
