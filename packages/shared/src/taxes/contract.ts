import { z } from 'zod'
import { forFeature } from '../common/errors'
import { paginated } from '../common/schemas'
import {
  creditNoteDownload,
  creditNoteDownloadInput,
  creditNoteRow,
  creditNotesInput,
  emailCreditNotesInput,
  emailCreditNotesOutput,
  exportScheduleInput,
  periodPayment,
  periodPaymentsInput,
  remitInput,
  remitOutput,
  remitStart,
  remitStartInput,
  reverseRemittanceInput,
  reverseRemittanceOutput,
  taxesInput,
  taxesMonth,
} from './taxes-schema'

// Finance slice 10 (plan §4, §6; decisions 0085 and 0086): WHT remittances and their credit
// notes, on `finance.tax`. Company-level: a member limited to projects sees none; another
// organization's company, or one out of scope, is NOT_FOUND. Two-step for every write. Reads 120
// a minute, writes 30. PR 1 carries the month, its payments and recording a remittance; PR 2 the
// credit notes' list, PDF and email; PR 3 the schedule export; PR 4 the reversal (decision 0086).
const taxes = forFeature('finance.tax')

export const taxesContract = {
  /**
   * finance.view. A month's WHT per company and authority: withheld, remitted, left, the due
   * date from the rule, the remittances and the earlier months with WHT left. Defaults to the
   * month with the earliest WHT left, else last month. NOT_FOUND for a company out of scope.
   */
  month: taxes.input(taxesInput).output(taxesMonth),
  /** finance.view. The payments behind a period, paid on then payment order. NOT_FOUND. */
  payments: taxes.input(periodPaymentsInput).output(paginated(periodPayment)),
  /** finance.create. What the Record remittance sheet opens with; refusals as data. NOT_FOUND. */
  remitStart: taxes.input(remitStartInput).output(remitStart),
  /**
   * finance.create, two-step. Records what was paid to the authority for the period: every live
   * payment with WHT in it, not yet remitted, paid on or before `paidOn`. Posts Dr WHT payable per
   * vendor / Cr the bank and issues one credit note per payment, in one transaction. Idempotent
   * on `requestKey`. NOT_FOUND. CONFLICT `nothing_to_remit`, `stale`, `reversal_waiting`
   * (`requestId`), `account_unavailable`, `books_locked`, `books_before_start`,
   * `books_not_started`, `request_key_reused`. BAD_REQUEST `date_in_future`, `before_period`.
   */
  remit: taxes.input(remitInput).output(remitOutput),
  /** finance.view. A remittance's credit notes, by number, with their email state. NOT_FOUND. */
  creditNotes: taxes.input(creditNotesInput).output(paginated(creditNoteRow)),
  /**
   * finance.view. A 5-minute link to a credit note's PDF, drawn from its snapshot and stored on
   * the first download; each link audited. NOT_FOUND. CONFLICT `pdf_failed`.
   */
  creditNoteDownload: taxes.input(creditNoteDownloadInput).output(creditNoteDownload),
  /**
   * finance.create, two-step. Queues a remittance's credit notes for their vendors (every note
   * not yet sent, or the `ids` given for Email again); one email per vendor goes after commit,
   * and the 5-minute cron sends what's left (decision 0064). NOT_FOUND. CONFLICT
   * `too_many_emails` (a note emailed 3 times today), `remittance_reversed` (its notes are
   * cancelled).
   */
  emailCreditNotes: taxes.input(emailCreditNotesInput).output(emailCreditNotesOutput),
  /**
   * finance.export, two-step. The period's WHT lines as CSV (owner Q4): a header block (company,
   * TIN, authority, period, generated), then each line with its vendor (a person's TIN as its last
   * 4), payment, bill, category, base, rate, WHT and remittance. Audited without amounts.
   * NOT_FOUND. BAD_REQUEST `too_many_lines` (50,000).
   */
  exportSchedule: taxes.input(exportScheduleInput).output(z.file()),
  /**
   * finance.edit, two-step (decision 0086). Asks to reverse a remittance with a reason, through
   * *Reverse a WHT remittance* (refused with no rule; never approved by the asker or whoever
   * recorded it). Nothing changes while it waits. On the last approval the mirror entry posts
   * that day (Lagos), its credit notes are cancelled, its payments are to remit again, and the
   * vendors who were emailed a note get a cancellation. NOT_FOUND. CONFLICT
   * `remittance_reversed`, `reversal_pending` (`requestId`), `books_locked` (today),
   * `account_off`, `no_rule`, `no_approver`.
   */
  reverseRemittance: taxes.input(reverseRemittanceInput).output(reverseRemittanceOutput),
}
