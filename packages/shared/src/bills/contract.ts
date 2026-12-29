import { forFeature } from '../common/errors'
import {
  billPayPreview,
  billPayPreviewInput,
  billPayStart,
  billPayStartInput,
  payBillInput,
  reverseBillPaymentInput,
} from './bill-payment-schema'
import {
  bill,
  billById,
  billDraft,
  billDraftInput,
  billInput,
  billInvoiceLink,
  billList,
  listBillsInput,
  payBillOutput,
  reverseBillPaymentResult,
  sendBillInput,
  sendBillResult,
  unbilled,
  unbilledInput,
  updateBillInput,
  updateVendorTaxInput,
  vendorTaxDetails,
  vendorTaxInput,
  voidBillInput,
  voidBillResult,
} from './schema'

// Finance slice 8 (plan §4, §6): bills and vendor tax details, on `finance.vendor_bills`. Bills
// are company-level (Q13): a member limited to projects sees none and can't record one; another
// organization's bill, vendor or PO, or a company out of scope, is NOT_FOUND. Two-step for every
// write. Reads 120 a minute, writes 30.
const bills = forFeature('finance.vendor_bills')

export const billsContract = {
  /** finance.view. To pay by due date, the other chips newest first. */
  list: bills.input(listBillsInput).output(billList),
  /** finance.view. NOT_FOUND. */
  get: bills.input(billById).output(bill),
  /** finance.view. New bill's one read. NOT_FOUND (company, vendor or PO elsewhere). */
  draft: bills.input(billDraftInput).output(billDraft),
  /** finance.view. Per PO line: received, billed, held and available, deliveries oldest first. */
  unbilled: bills.input(unbilledInput).output(unbilled),
  /**
   * finance.create in the company. One transaction: the bill's projects FOR KEY SHARE in id
   * order, PO FOR UPDATE, deliveries FOR SHARE, bill, lines, takes, audit. CONFLICT `books_not_started`, `books_locked`, `books_before_start`,
   * `invoice_exists` (`bill`), `over_unbilled` (`poLineId`, `left`), `invoice_total_differs`,
   * `vat_rule_missing`, `vendor_archived`, `po_not_billable`, `account_not_allowed`,
   * `ledger_not_set_up`. BAD_REQUEST `date_in_future`, `bill_before_invoice`,
   * `due_before_invoice`, `project_other_company`, `po_other_vendor`, `no_vat_reason`,
   * `project_needed` (property under development always needs one), `line_amount_zero`,
   * `amount_too_large`, `file_unavailable`.
   */
  create: bills.input(billInput).output(bill),
  /** finance.create. As create, plus NOT_FOUND and CONFLICT `stale`, `bill_not_draft`. */
  update: bills.input(updateBillInput).output(bill),
  /**
   * finance.create. Through approval (`finance.bill.approve`, never without a rule). CONFLICT
   * `stale`, `bill_not_draft`, `invoice_missing`, `no_rule`, `no_approver`, `approval_pending`,
   * `books_locked`, `books_before_start`, `vendor_archived`; BAD_REQUEST `reason_required`.
   */
  send: bills.input(sendBillInput).output(sendBillResult),
  /**
   * finance.edit. A draft or waiting bill is voided at once (a waiting bill's request cancelled
   * first). An approved one's void goes for approval (`finance.bill.void`, decision 0082, never
   * without a rule); the last approval posts the mirror. CONFLICT `stale`, `bill_void`,
   * `bill_paid`, `void_pending`, `books_locked`, and the engine's `no_rule`, `no_approver`.
   */
  void: bills.input(voidBillInput).output(voidBillResult),
  /**
   * finance.view. A 5-minute link to the bill's invoice, always a download (decision 0025),
   * audited. NOT_FOUND without an attached invoice.
   */
  invoiceLink: bills.input(billById).output(billInvoiceLink),
  // Finance slice 9 (plan §4, §5): paying a bill, on the same flag. finance.create, two-step.
  /** What the Record payment sheet opens with. NOT_FOUND. */
  payStart: bills.input(billPayStartInput).output(billPayStart),
  /** The WHT the payment would keep back, worked out on the server; refusals as data. NOT_FOUND. */
  payPreview: bills.input(billPayPreviewInput).output(billPayPreview),
  /**
   * Records what the bank paid, posting the entry in the same transaction. Idempotent on
   * `requestKey`. NOT_FOUND. CONFLICT `bill_not_payable`, `bill_void`, `void_pending`, `stale`,
   * `over_outstanding`, `wht_rule_missing`, `wht_state_missing`, `account_unavailable`,
   * `books_not_started`, `books_locked`, `books_before_start`, `request_key_reused`,
   * `bank_not_positive`. BAD_REQUEST `date_in_future`, `paid_before_bill`.
   */
  pay: bills.input(payBillInput).output(payBillOutput),
  /**
   * finance.edit, two-step (decision 0084). Asks to reverse a live payment, through approval
   * (`finance.bill_payment.reverse`, never without a rule; not the asker nor whoever recorded
   * it). Nothing changes while it waits; the last approval posts the mirror on its Lagos day and
   * moves the bill back. NOT_FOUND. CONFLICT `stale`, `payment_reversed`, `reversal_pending`
   * (`requestId`), `books_locked` (today), `account_off`, and the engine's `no_rule`, `no_approver`.
   */
  reversePayment: bills.input(reverseBillPaymentInput).output(reverseBillPaymentResult),
}

export const vendorTaxContract = {
  /** finance.view. NOT_FOUND for a contact that isn't a vendor of the organization. */
  get: bills.input(vendorTaxInput).output(vendorTaxDetails),
  /**
   * finance.edit, two-step. CONFLICT `stale`, `vendor_archived`. BAD_REQUEST `tax_id_format`,
   * `tax_id_not_for_company`, `state_required`. The number is sealed (0081) and never returned.
   */
  update: bills.input(updateVendorTaxInput).output(vendorTaxDetails),
}
