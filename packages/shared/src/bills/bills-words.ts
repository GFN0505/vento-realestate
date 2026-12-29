import { Decimal } from '../common/decimal'
import { MONTHS, type NigerianState, stateLabel } from '../common/nigeria'
import { dueDateText, moneyText } from '../payments/words'
import { daysBetween } from '../projects/days'
import { unitFor } from '../projects/units'
import { percentText } from '../sales/prices'
import { type VendorTaxIdForm, WHT_CATEGORY_LABELS, type WhtCategory } from './catalog'

// A bill's words (Finance slice 8 plan §2, §4, §7; ux-writing): the refusals the API throws and
// the lines the web shows, in one place so both say the same thing.

/** "2000.000" → "2,000"; "12.500" → "12.5". */
export function quantityWords(quantity: string): string {
  const [whole = '0', fraction = ''] = new Decimal(quantity).toFixed(3).split('.')
  const kept = fraction.replace(/0+$/, '')
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${kept ? `.${kept}` : ''}`
}

/** "2,000 bags", "1 bag", "12.5 m³". */
export const quantityWithUnit = (quantity: string, unit: string): string =>
  `${quantityWords(quantity)} ${unitFor(unit, new Decimal(quantity).toFixed(3))}`

/** "Due 9 Jan 2027", "Due today", "1 day overdue", "12 days overdue" (Lagos today). */
export function billDueWords(dueDate: string, today: string): string {
  const late = daysBetween(dueDate, today)
  if (late <= 0) return late === 0 ? 'Due today' : `Due ${dueDateText(dueDate)}`
  return `${late} ${late === 1 ? 'day' : 'days'} overdue`
}

/** Whether a bill due on `dueDate` is overdue on `today`. */
export const isBillOverdue = (dueDate: string, today: string): boolean => dueDate < today

/** Rule 1 (Q1): New bill waits for the company's books. */
export const billBooksNotStartedMessage = (company: string): string =>
  `Start ${company}'s books first. Bills post to the ledger, so they wait for its opening balances.`

/** Rule 3: the same invoice from the same vendor in the same company. */
export const invoiceExistsMessage = (invoice: string, vendor: string, bill: string): string =>
  `${invoice} from ${vendor} is already recorded as ${bill}.`

/** Rule 5: more than is received and not billed on the PO line. */
export function overUnbilledMessage(available: string, unit: string, po: string): string {
  const one = new Decimal(available).eq(1)
  return `Only ${quantityWithUnit(available, unit)} ${one ? 'is' : 'are'} received and not billed on ${po}.`
}

/** Rule 8: the lines and the typed invoice total differ by ₦1.00 or more. */
export const invoiceTotalDiffersMessage = (lines: string, invoice: string): string =>
  `The lines come to ${moneyText(lines, 'NGN')} and the invoice says ${moneyText(invoice, 'NGN')}. Check the lines or the invoice total.`

/** Rule 9. */
export const INVOICE_MISSING_MESSAGE = 'Attach the invoice before sending this bill for approval.'

/** Rule 4: a PO that can't be billed. */
export const poNotBillableMessage = (po: string, status: 'cancelled' | 'draft'): string =>
  status === 'cancelled'
    ? `${po} is cancelled, so it can't be billed.`
    : `${po} isn't approved yet, so it can't be billed.`

export const poOtherVendorMessage = (po: string, vendor: string): string =>
  `${po} isn't from ${vendor}. Pick one of ${vendor}'s purchase orders.`

export const poOtherCompanyMessage = (po: string, company: string): string =>
  `${po} belongs to another company. Pick one of ${company}'s purchase orders.`

export const PO_LINE_NOT_ON_PO_MESSAGE = 'This line isn’t on the purchase order. Pick it again.'

export const PO_NEEDED_MESSAGE = 'Pick the purchase order for these lines.'

export const BILL_DATE_IN_FUTURE_MESSAGE = 'Enter a date on or before today.'

export const BILL_BEFORE_INVOICE_MESSAGE = 'Book the bill on or after its invoice date.'

export const DUE_BEFORE_INVOICE_MESSAGE = 'Pick a due date on or after the invoice date.'

/** A VAT-registered vendor's line set to No VAT (rule 7). */
export const NO_VAT_REASON_NEEDED_MESSAGE = 'Say why there is no VAT on this line.'

export const VAT_NOT_REGISTERED_MESSAGE = (vendor: string): string =>
  `${vendor} isn't VAT registered, so its lines have no VAT.`

export const ACCOUNT_NOT_ALLOWED_MESSAGE =
  "Bills can't post to this account. Pick an expense, prepayment, land, fixed asset or project account."

export const accountNeedsProjectMessage = (account: string): string =>
  `${account} needs a project. Pick the project for this line.`

export const BILL_STALE_MESSAGE = 'Someone changed this bill. Check it and try again.'

export const billNotDraftMessage = (bill: string, status: 'waiting' | 'approved' | 'other') =>
  status === 'waiting'
    ? `${bill} is waiting for approval. Cancel the request to change it.`
    : status === 'approved'
      ? `${bill} is approved, so it can't change.`
      : `${bill} can't change any more.`

/** An old-books line when the organization hasn't mapped Accrued expenses (2110) yet. */
export const ACCRUED_NOT_MAPPED_MESSAGE =
  'Your chart has no account for accrued expenses yet. Ask your accountant to set one on the chart page.'

/**
 * Old-books lines above what is left on 2110 in the company (0080): its balance from the
 * openings and journals, less what draft and waiting bills already hold.
 */
export const oldBooksOverMessage = (left: string): string =>
  new Decimal(left).gt(0)
    ? `Only ${moneyText(left, 'NGN')} from the old books is left to bill on Accrued expenses.`
    : 'Nothing from the old books is left to bill on Accrued expenses.'

/** Rule 2: the invoice date is closed, so the bill is booked on the first open day. */
export function billDateMovedText(
  books: { lockedThrough: string | null; ledgerStartOn: string | null },
  invoiceDate: string,
  billDate: string,
): string | null {
  if (billDate === invoiceDate) return null
  const stays = `The invoice date stays ${dueDateText(invoiceDate).slice(0, -5)}.`
  if (books.lockedThrough && invoiceDate <= books.lockedThrough) {
    const month = MONTHS[Number(books.lockedThrough.slice(5, 7)) - 1] ?? ''
    return `${month} is locked, so this bill is booked on ${dueDateText(billDate)}. ${stays}`
  }
  return `The books start after ${dueDateText(books.ledgerStartOn ?? invoiceDate)}, so this bill is booked on ${dueDateText(billDate)}. ${stays}`
}

/** Rule 5 (amber): "₦9,900.00 a bag · PO says ₦9,800.00". */
export const rateDiffersText = (rate: string, poRate: string, unit: string): string =>
  `${moneyText(rate, 'NGN')} a ${unit} · PO says ${moneyText(poRate, 'NGN')}`

/** "VAT on the PO was ₦1,470,000.00" (rule 7). */
export const vatOnPoText = (amount: string): string =>
  `VAT on the PO was ${moneyText(amount, 'NGN')}`

/** Code-free words for a category with no rule on the day (spec copy). */
export const whtRuleMissingMessage = (category: WhtCategory, dayText: string): string =>
  `No WHT rate for ${WHT_CATEGORY_LABELS[category].toLowerCase()} on ${dayText}. Ask Vento Real Estate support.`

/** The small-business rule beside the switch: "₦2,000,000.00 a month, with a TIN". */
export const smallBusinessRuleText = (limit: string): string =>
  `${moneyText(limit, 'NGN')} a month, with a TIN`

/** The WHT preview for a small business: the exemption is decided with the month's payments. */
export const smallBusinessWhtNote = (limit: string): string =>
  `Small business: may be exempt while this month's payments to them stay under ${moneyText(limit, 'NGN')}.`

/** Vendor tax details: a company's TIN is on its contact (0081). */
export const TAX_ID_NOT_FOR_COMPANY_MESSAGE = "A company's TIN is on its contact details."

export const STATE_REQUIRED_MESSAGE = 'Pick the state this person lives in.'

/** A contact holding a sealed tax ID can't become a company (0081). */
export const taxIdHeldMessage = (name: string, form: 'nin' | 'tax_id'): string =>
  `Remove ${name}'s ${form === 'nin' ? 'NIN' : 'Tax ID'} before making them a company.`

export const VENDOR_TAX_STALE_MESSAGE =
  "Someone changed this vendor's details. Check the latest, then save again."

/** "Days since received" for the checklist and the list (plan §5). */
export const daysAgoText = (days: number): string => `${days} ${days === 1 ? 'day' : 'days'}`

/** A draft's vendor is fixed once recorded (the number and invoice belong to it). */
export const BILL_VENDOR_FIXED_MESSAGE =
  "A bill's vendor can't change. Void it and record it again for the right vendor."

/** An archived vendor takes no new bills. */
export const billVendorArchivedMessage = (vendor: string): string =>
  `${vendor} is archived. Restore the vendor to record a bill.`

/** The partial unique index caught a second save of the same invoice in a race. */
export const INVOICE_EXISTS_RACE_MESSAGE =
  'This invoice from this vendor was just recorded. Open Bills to find it.'

/** Rule 11: who can't approve a bill, in the words they see. */
export const BILL_MAKER_EXCLUDED = 'You made this bill, so someone else approves it.'
export const BILL_CHANGER_EXCLUDED = 'You changed this bill, so someone else approves it.'

/** The approval's title: "Bill BILL-0001 · BUA Distributors Ltd". */
export const billApprovalTitle = (bill: string, vendor: string): string =>
  `Bill ${bill} · ${vendor}`

/** A billed delivery can't be reversed (Projects' Reverse delivery, plan §5 "isBilled"). */
export const goodsBilledMessage = (grn: string, bill: string): string =>
  `${grn} is billed on ${bill}. Void the bill first.`

/** A PO line under half a kobo: quantity × rate rounds to nothing. */
export const LINE_AMOUNT_ZERO_MESSAGE =
  'This line comes to less than ₦0.01. Check the quantity and the rate.'

/** Vendor tax details of an archived vendor, as Edit vendor says it. */
export const vendorTaxArchivedMessage = (vendor: string): string =>
  `${vendor} is archived. Restore it to make changes.`

// Finance slice 8 PR 2: sending, approving, voiding and the WHT preview -------------------------

/** The approval found the bill moved on since it was sent (StaleError's note). */
/** The company's VAT on costs moved after the approver read how the VAT would post. */
export const VAT_ON_COSTS_CHANGED_MESSAGE =
  'VAT on costs changed since this was sent. Send it again.'

export const BILL_CHANGED_MESSAGE = 'This bill changed after it was sent. Check it and send again.'

/** A delivery the bill takes was reversed, or its vendor archived, while it waited. */
export const billDeliveryGoneMessage = (grn: string): string =>
  `${grn} was reversed after this bill was sent. Check the bill and send it again.`

export const billAlreadyVoidMessage = (bill: string): string => `${bill} is already void.`

/** Slice 9: a bill with a payment is never voided. */
export const billPaidMessage = (bill: string): string =>
  `${bill} has payments recorded, so it can't be voided.`

export const billVoidedNotice = (bill: string): string => `${bill} voided`

// Finance slice 8 PR 5 (decision 0082): an approved bill's void goes for approval -------------

/** The void's approval title: "Void bill BILL-0001 · BUA Distributors Ltd". */
export const billVoidApprovalTitle = (bill: string, vendor: string): string =>
  `Void bill ${bill} · ${vendor}`

/** A second void, or (slice 9) a payment, while a void of the bill waits. */
export const billVoidPendingMessage = (bill: string): string =>
  `A void of ${bill} is already waiting for approval. See the request on the bill.`

/** The void's approval found the bill moved on since it was asked (StaleError's note). */
export const billVoidChangedMessage = (bill: string): string =>
  `${bill} changed after this void was asked. Check the bill and ask again.`

/** The void's approval found a payment on the bill (slice 9). */
export const billVoidPaidMessage = (bill: string): string =>
  `${bill} has payments recorded since this void was asked, so it can't be voided.`

/** The void's approval found the asker no longer has the bill's company (StaleError's note). */
export const billVoidScopeMessage = (company: string): string =>
  `You no longer have ${company}, so this void can't run. Ask someone who does.`

/** An account on the bill's entry was archived or switched off: the mirror can't post to it. */
export const billVoidAccountOffMessage = (bill: string, account: string, company: string): string =>
  `${account} is archived or switched off for ${company}, so ${bill}'s entry can't be reversed. Switch it back on, then ask again.`

/** The approver's toast: "BILL-0001 voided · JE-0221 reverses JE-0215". */
export const billVoidApprovedNotice = (bill: string, mirror: string, entry: string): string =>
  `${bill} voided · ${mirror} reverses ${entry}`

/** The approver's toast: "BILL-0001 approved · JE-0215 posted". */
export const billApprovedNotice = (bill: string, entry: string): string =>
  `${bill} approved · ${entry} posted`

/** The bill's entry: "Bill BILL-0001 · BUA Distributors Ltd · BUA-INV-55821". */
export const billEntryDescription = (bill: string, vendor: string, invoice: string): string =>
  `Bill ${bill} · ${vendor} · ${invoice}`

/** The void's mirror: "Void of bill BILL-0001 · BUA Distributors Ltd · BUA-INV-55821". */
export const billVoidEntryDescription = (bill: string, vendor: string, invoice: string): string =>
  `Void of bill ${bill} · ${vendor} · ${invoice}`

/** How the bill's VAT posts (Q7): copied from Books settings when it is approved. */
export const vatTreatmentText = (v: 'add_to_cost' | 'claim_back'): string =>
  v === 'claim_back' ? 'claimed back' : "added to the project's cost"

/** Under the WHT preview while it stands (plan §2). */
export const WHT_PREVIEW_NOTE = 'Worked out again on the payment date.'

/** Beside the note while any rule it used isn't confirmed by an accountant. */
export const WHT_UNVERIFIED_NOTE = "Rules aren't confirmed by an accountant yet."

/**
 * One line of the approval's WHT: "WHT about ₦392,000.00 · 2% supply of goods at today's rule", or
 * "… · 4%, doubled without a TIN"; a category with no rule says so, never 0%.
 */
export function whtAboutText(
  category: WhtCategory,
  rate: string | null,
  amount: string | null,
  doubled: boolean,
): string {
  if (rate === null || amount === null) return whtMissingText(category)
  return `WHT about ${moneyText(amount, 'NGN')} · ${whtHowText(category, rate, doubled)}`
}

/** "2% supply of goods at today's rule", "4%, doubled without a TIN at today's rule". */
export function whtHowText(category: WhtCategory, rate: string, doubled: boolean): string {
  const what = WHT_CATEGORY_LABELS[category].toLowerCase()
  const how = doubled
    ? `${percentText(rate)}, doubled without a TIN`
    : `${percentText(rate)} ${what}`
  return `${how} at today's rule`
}

/** A category with no rule today: never 0%. */
export const whtMissingText = (category: WhtCategory): string =>
  `No WHT rate for ${WHT_CATEGORY_LABELS[category].toLowerCase()} today`

/** "To pay after WHT about" can't be worked out while a line's rule is missing. */
export const WHT_INCOMPLETE_TEXT = 'A line has no WHT rate today.'

/**
 * Where a vendor is for tax: a person is "Resident in Nigeria · Lagos", a company "Based in
 * Nigeria · Lagos"; outside, "Not resident in Nigeria" / "Based outside Nigeria".
 */
export function residencyText(
  kind: 'company' | 'individual',
  resident: boolean,
  state: NigerianState | null,
): string {
  const person = kind === 'individual'
  if (!resident) return person ? 'Not resident in Nigeria' : 'Based outside Nigeria'
  const where = person ? 'Resident in Nigeria' : 'Based in Nigeria'
  return state ? `${where} · ${stateLabel(state)}` : where
}

/** Beside a vendor with no TIN (company) or tax ID (person): what it costs them. */
export const NO_TAX_ID_WHT_TEXT = 'Without a tax ID, WHT on their bills is doubled.'

/** New bill, a VAT-registered vendor and no VAT rule on the bill date: the save is refused. */
export const vatRuleMissingOnText = (dayText: string): string =>
  `Vento Real Estate has no VAT rate for ${dayText} yet, so this bill can't be saved. Contact Vento Real Estate support.`

/** "Rejected by Aisha Bello · “Wrong invoice date”": what came back on the bill's history. */
export const billSentBackNote = (comment: string | null): string | null =>
  comment ? `“${comment}”` : null

/**
 * The vendor's tax ID as an approval request and its email show it: a company's TIN with its last
 * 4 ("TIN ••••0001"); a person's sealed NIN or Tax ID only as being on file, never any digits.
 */
export function approvalTaxIdText(
  kind: 'company' | 'individual',
  taxId: { form: VendorTaxIdForm | 'company_tin'; last4: string } | null,
): string {
  if (kind === 'company') return taxId ? `TIN ••••${taxId.last4}` : 'No TIN'
  if (!taxId) return 'No tax ID'
  return taxId.form === 'nin' ? 'NIN on file' : 'Tax ID on file'
}
