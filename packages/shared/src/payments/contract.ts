import { z } from 'zod'
import { billsContract, vendorTaxContract } from '../bills/contract'
import { forFeature } from '../common/errors'
import { financeHome, financeHomeInput } from '../finance/home-schema'
import { financeOverview, financeOverviewInput } from '../finance/overview-schema'
import { listOwedInput, owedList } from '../finance/owed-schema'
import { bankBalances, bankBalancesInput } from '../ledger/views'
import {
  previewRemindersInput,
  reminderPreview,
  sendRemindersInput,
  sendRemindersOutput,
} from '../sales/reminders-schema'
import { taxesContract } from '../taxes/contract'
import {
  collectionAccountById,
  collectionAccountList,
  collectionAccountRow,
  collectionAccountSaved,
  createCollectionAccountInput,
  listCollectionAccountsInput,
  restoreCollectionAccountInput,
  updateCollectionAccountInput,
} from './accounts-schema'
import {
  createPlanTemplateInput,
  listPlanTemplatesInput,
  planTemplateById,
  planTemplateList,
  planTemplateRow,
  planTemplatesForProject,
  planTemplatesForProjectInput,
  updatePlanTemplateInput,
} from './plans-schema'
import {
  clearHeldCashInput,
  clearHeldCashOutput,
  emailReceiptOutput,
  heldCashList,
  heldCashRow,
  listReceiptsInput,
  receiptById,
  receiptDetail,
  receiptDraft,
  receiptLinkInput,
  receiptLinkOutput,
  receiptList,
  receiptRate,
  receiptRateInput,
  receiptSubscriptions,
  receiptSubscriptionsInput,
  recordReceiptInput,
  recordReceiptOutput,
  reverseReceiptInput,
  reverseReceiptOutput,
  subscriptionReceiptLinkInput,
  subscriptionReceipts,
  subscriptionReceiptsInput,
} from './receipts-schema'
import {
  recordRefundPaymentInput,
  recordRefundPaymentOutput,
  refundBySubscription,
  refundSummary,
} from './refunds-schema'
import { scheduleInput, scheduleResult } from './schedule-schema'
import { paymentSettings, setRemindersInput } from './settings-schema'
import { emailStatementInput, emailStatementOutput, statementInput } from './statement-schema'

// Payments slice 1 (plan §5). Plans and schedules ride the `sales` flag under `sales.*`: the plan
// step is part of selling. Reads need Sales view; writes need Settings edit with every company
// ("Only owners and admins change payment plans.").
const sales = forFeature('sales')

export const planTemplatesContract = {
  /** sales.view. Live (default) or retired, A–Z, with "In use" counts and the default. */
  list: sales.input(listPlanTemplatesInput).output(planTemplateList),
  /** sales.view. Live templates offered on a project the viewer can see. NOT_FOUND (project). */
  forProject: sales.input(planTemplatesForProjectInput).output(planTemplatesForProject),
  /**
   * settings.edit with every company. CONFLICT `name_taken`, `too_many_templates`; NOT_FOUND
   * for a project outside the organization.
   */
  create: sales.input(createPlanTemplateInput).output(planTemplateRow),
  /**
   * settings.edit with every company. Never changes a subscription (they copied it). CONFLICT
   * `stale`, `name_taken`, `template_retired`, `default_retire` (unsetting the default).
   */
  update: sales.input(updatePlanTemplateInput).output(planTemplateRow),
  /** settings.edit with every company. Idempotent (Undo is restore). CONFLICT `default_retire`. */
  retire: sales.input(planTemplateById).output(planTemplateRow),
  /** settings.edit with every company. Idempotent. CONFLICT `name_taken`, `too_many_templates`. */
  restore: sales.input(planTemplateById).output(planTemplateRow),
  /** settings.edit with every company. CONFLICT `template_in_use`, `default_retire`. */
  remove: sales.input(planTemplateById).output(z.void()),
  /** settings.edit with every company. CONFLICT `template_retired`. */
  setDefault: sales.input(planTemplateById).output(planTemplateRow),
}

export const schedulesContract = {
  /**
   * sales.view. The shared `buildSchedule` on the server: the same rows, totals, errors and
   * digest the browser works out. Nothing is read or written.
   */
  preview: sales.input(scheduleInput).output(scheduleResult),
}

// Payments slice 2 (plan §5): money rides the `finance` flag under `finance.*`. Company and
// project limits apply everywhere (the subscription's company and project); another company's or
// organization's id is NOT_FOUND.
const finance = forFeature('finance')

export const collectionAccountsContract = {
  /** finance.view. Within the viewer's companies; `entityId` narrows. */
  list: finance.input(listCollectionAccountsInput).output(collectionAccountList),
  /**
   * finance.edit in the company. CONFLICT `account_taken`; NOT_FOUND (company). Shown on letters
   * (B7): added hidden and sent to the Owner to show (`waiting`, `notice`); CONFLICT `no_rule`,
   * `no_approver`; BAD_REQUEST `reason_required`.
   */
  create: finance.input(createCollectionAccountInput).output(collectionAccountSaved),
  /**
   * finance.edit in the company. CONFLICT `stale`, `account_taken`, `account_in_use` (number,
   * bank or currency changed once a receipt names it), `archived`. A change buyers would see (B7)
   * waits for the Owner and changes nothing meanwhile; CONFLICT `approval_pending` when one
   * already waits. Turning *Show on letters* off, or editing a hidden account, is instant and ends
   * any waiting request.
   */
  update: finance.input(updateCollectionAccountInput).output(collectionAccountSaved),
  /**
   * finance.edit. Idempotent. Ends a change waiting for the Owner; taking a company's last shown
   * account in a currency off letters emails its owners (B7).
   */
  archive: finance.input(collectionAccountById).output(collectionAccountRow),
  /**
   * finance.edit. Idempotent. CONFLICT `account_taken`. An account that was shown on letters comes
   * back hidden and asks the Owner to show it again (B7, coordinator answer 3: `reason`, with
   * `no_rule`, `no_approver`, `reason_required` as for update); a hidden one is back at once.
   */
  restore: finance.input(restoreCollectionAccountInput).output(collectionAccountSaved),
  /**
   * Finance slice 4 (decision 0073): each asked bank account's ledger balance as at the Lagos
   * today, at booked rates. finance.view, on `finance.ledger`; ids outside scope or organization
   * are left out, and a member limited to projects gets none.
   */
  balances: forFeature('finance.ledger').input(bankBalancesInput).output(bankBalances),
}

export const receiptsContract = {
  /**
   * finance.create. The Record receipt picker: SUB, buyer, phone or unit; optionally one company
   * (`entityId`, still inside the member's scope) and one currency. Rate-limited.
   */
  subscriptions: finance.input(receiptSubscriptionsInput).output(receiptSubscriptions),
  /** finance.create. One read for the sheet. CONFLICT `subscription_closed`. */
  draft: finance.input(subscriptionReceiptsInput).output(receiptDraft),
  /**
   * finance.create (Finance slice 7). The CBN rate offered for `on` in the sale's currency, or
   * null (a naira sale, none in the window, or `finance.ledger` unavailable). NOT_FOUND for a sale
   * outside scope or organization. 120 a minute.
   */
  rate: finance.input(receiptRateInput).output(receiptRate),
  /**
   * finance.create. One transaction: the subscription locked first, receipt, allocations, audit,
   * ledger seam, Sales told. CONFLICT `subscription_closed`, `allocation_changed`,
   * `possible_duplicate_receipt` (with the match), `wrong_currency`, `account_not_company`;
   * BAD_REQUEST `date_in_future`, `date_before_subscription`, `fx_needed`, `method_not_allowed`.
   */
  record: finance.input(recordReceiptInput).output(recordReceiptOutput),
  /** finance.view. Newest first; the month's counted total. */
  list: finance.input(listReceiptsInput).output(receiptList),
  /** finance.view. */
  get: finance.input(receiptById).output(receiptDetail),
  /** finance.view. A 5-minute link. CONFLICT `receipt_held`, `pdf_failed`. */
  pdfLink: finance.input(receiptLinkInput).output(receiptLinkOutput),
  /** finance.view. Emails the PDF to the buyer only. CONFLICT `receipt_held`, `no_email`. */
  email: finance.input(receiptById).output(emailReceiptOutput),
  /**
   * finance.edit. Always through approval (`finance.receipt.reverse`, never without a rule).
   * CONFLICT `already_reversed`, `approval_pending`, `no_rule`, `no_approver`.
   */
  reverse: finance.input(reverseReceiptInput).output(reverseReceiptOutput),
}

export const heldCashContract = {
  /** compliance.edit. Held receipts in the viewer's companies, oldest first. */
  list: finance.input(z.strictObject({})).output(heldCashList),
  /** compliance.edit. */
  get: finance.input(receiptById).output(heldCashRow),
  /**
   * compliance.edit, not the recorder or the sale's agent (unless nobody else could). Issues and
   * emails the receipt after commit. FORBIDDEN `clearer_is_recorder`, `clearer_is_agent`;
   * CONFLICT `not_held`.
   */
  clear: finance.input(clearHeldCashInput).output(clearHeldCashOutput),
}

// Payments slice 4 (Sales slice 7 plan §4): the statement of account, drawn when asked and never
// stored. Sales view or Finance view (checked in the service), within the sale's company and
// project; another organization's sale is NOT_FOUND.
export const statementsContract = {
  /** sales.view or finance.view. The PDF, drawn now; audited. CONFLICT `pdf_failed`. */
  pdf: finance.input(statementInput).output(z.file()),
  /**
   * sales.create or finance.edit (as emailing a letter). Emails the PDF to the sale's buyer only;
   * audited when sent. At most 3 a sale per Lagos day. CONFLICT `no_email`, `pdf_failed`,
   * `recently_sent`. Rate-limited (5 a minute).
   */
  email: finance.input(emailStatementInput).output(emailStatementOutput),
}

// Payments slice 4: automatic reminders' one switch (Settings → Payment plans), off until Finance
// turns it on. Unavailable without `finance` (NOT_FOUND), like every reminder.
export const paymentSettingsContract = {
  /** finance.view, 60 a minute. The switch, who last changed it, and buyers without an email. */
  get: finance.input(z.strictObject({})).output(paymentSettings),
  /** finance.edit with every company, 10 a minute. Audited; the same state again is a no-op. */
  setReminders: finance.input(setRemindersInput).output(paymentSettings),
}

// Payments slice 5: refunds after a sale ends with money received. The refund due is recorded by
// the ending (Sales); Finance records each payment once the bank has paid it. Reversing a refund
// payment and refunding credit on a live sale are follow-ups.
export const refundsContract = {
  /**
   * sales.view or finance.view (checked in the service), within the sale's company and project.
   * Null when the sale has no refund. NOT_FOUND outside scope.
   */
  get: finance.input(refundBySubscription).output(refundSummary.nullable()),
  /**
   * finance.create in the refund's company. One transaction under the refund row's lock; audited;
   * ledger seam. Idempotent on `requestKey`. CONFLICT `over_due`, `account_unavailable`,
   * `request_key_reused`; BAD_REQUEST `paid_on`, `fx_needed`, `fx_date_invalid`.
   */
  recordPayment: finance.input(recordRefundPaymentInput).output(recordRefundPaymentOutput),
}

// Finance slice 1: the overview, Buyers who owe, and Send reminder from Finance's own page (owner,
// 23 Dec 2026, Q1). The reminders are payments' manual reminders, the same service as Sales':
// one a sale a Lagos day from either page, nothing from 20:00 to 08:00 Lagos.
export const financeOwedContract = {
  /**
   * finance.view, 120 a minute. Active sales with something overdue or due in 7 days, within the
   * viewer's companies and projects (outside them: an empty page). Totals and chip counts.
   */
  list: finance.input(listOwedInput).output(owedList),
}

export const financeRemindersContract = {
  /**
   * finance.create, 30 a minute. Each buyer's email exactly as it would go, or why it's skipped.
   * NOT_FOUND for the whole call if any id is outside the member's companies or projects.
   */
  preview: finance.input(previewRemindersInput).output(reminderPreview),
  /**
   * finance.create, 30 a minute. Records each reminder, then emails after commit. Idempotent on
   * `requestKey`. CONFLICT `quiet_hours`, `request_key_reused`.
   */
  send: finance.input(sendRemindersInput).output(sendRemindersOutput),
}

export const financeContract = {
  /**
   * finance.view (the refund queue: finance.create). Overdue, collected this month and refunds
   * due, over the member's scope; outside scope gives empty parts.
   */
  home: finance.input(financeHomeInput).output(financeHome),
  /**
   * finance.view, 60 a minute. The tiles available to the organization (others are absent), over
   * the member's scope; ?entity= outside it gives empty figures.
   */
  overview: finance.input(financeOverviewInput).output(financeOverview),
  owed: financeOwedContract,
  reminders: financeRemindersContract,
  refunds: refundsContract,
  collectionAccounts: collectionAccountsContract,
  receipts: receiptsContract,
  heldCash: heldCashContract,
  statements: statementsContract,
  settings: paymentSettingsContract,
  /** Finance slice 8: vendor bills and vendor tax details, on `finance.vendor_bills`. */
  bills: billsContract,
  vendorTax: vendorTaxContract,
  /** Finance slice 10: WHT remittances and credit notes, on `finance.tax`. */
  taxes: taxesContract,
}

/** Sales' view of a subscription's receipts (sales.view, subscription scope). */
export const subscriptionReceiptsContract = {
  receipts: forFeature('sales').input(subscriptionReceiptsInput).output(subscriptionReceipts),
  /** A held receipt has no PDF yet: CONFLICT `receipt_held`. */
  receiptLink: forFeature('sales').input(subscriptionReceiptLinkInput).output(receiptLinkOutput),
}
