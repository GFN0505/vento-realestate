import {
  type ApprovalActionKey,
  BILL_STATUS_LABELS,
  type BillChip,
  type BillStatus,
  Decimal,
  moneyText,
  percentText,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { compactNaira } from '@/features/projects/costs/money-words'

/*
 * Bills' words on screen (Finance spec *UI copy* → Bills and Bills to pay; ux-writing). The
 * refusals and the shared lines ("₦9,900.00 a bag · PO says ₦9,800.00") are in
 * `@vento/shared` bills-words, so the API and the web say the same thing. "Company", never
 * "entity" (decision 0018); money always with its currency, never a float.
 */

/** Voiding an approved bill (decision 0082): its own approval action. */
export const BILL_VOID: ApprovalActionKey = 'finance.bill.void'

/** Reversing a bill payment (decision 0084): its own approval action, per payment. */
export const PAYMENT_REVERSE: ApprovalActionKey = 'finance.bill_payment.reverse'

export const BILLS_COPY = {
  title: 'Bills',
  newBill: 'New bill',
  search: 'Search bills',
  searchPlaceholder: 'Bill or invoice number',
  loadError: 'Bills couldn’t load. Check your connection and try again.',
  filteredEmpty: 'No bills match these filters.',
  clearFilters: 'Clear filters',
  billGone: 'This bill isn’t here. It may be in a company you can’t see.',
  billError: 'This bill couldn’t load. Check your connection and try again.',
  saveDraft: 'Save draft',
  send: 'Send for approval',
  sendAgain: 'Send again',
  edit: 'Edit',
  voidBill: 'Void bill',
  offline: 'You’re offline. Save when you’re back online; what you typed stays.',
  tooLarge: 'Amount is too large',
  makerNote: 'Whoever made or changed it can’t approve it.',
  askerNote: 'Whoever asked can’t approve it.',
  sendVoid: 'Send for approval',
  sendVoidOffline: 'You’re offline. Send it when you’re back online.',
  voidOffline: 'You’re offline. Void it when you’re back online.',
  addRule: 'Add a rule in Approval rules.',
  voidWaiting: 'Void waiting',
  voidStaysApproved: 'The bill stays approved and in the books.',
  addApprover: 'Add another approver to the rule.',
  attachFirst: 'Attach the invoice to send this bill for approval.',
  recordPayment: 'Record payment',
  pickBill: 'Pick a bill to pay.',
  left: (amount: string) => `${compactNaira(amount)} left`,
} as const

/** The chips in plan §7's order: To pay, Waiting for approval, Drafts, Paid, All. */
export const BILL_CHIP_OPTIONS = [
  { value: 'to_pay', label: 'To pay' },
  { value: 'waiting', label: 'Waiting for approval' },
  { value: 'drafts', label: 'Drafts' },
  { value: 'paid', label: 'Paid' },
  { value: 'all', label: 'All' },
] as const satisfies readonly { value: BillChip; label: string }[]

/** Each chip's empty list, with no search or filter: what it holds and why it's empty. */
export const BILL_CHIP_EMPTY: Readonly<Record<BillChip, string>> = {
  to_pay: "Nothing to pay. Approved bills appear here until they're paid.",
  waiting: 'Nothing waiting. Bills sent for approval wait here until someone approves them.',
  paid: 'No paid bills yet. Bills move here once they’re paid in full.',
  drafts: "No drafts. Bills you start and don't send stay here.",
  all: 'No bills yet. A bill records a vendor’s invoice, from a purchase order or free lines.',
}

const TONES: Readonly<Record<BillStatus, StatusTone>> = {
  draft: 'slate',
  waiting: 'amber',
  approved: 'blue',
  part_paid: 'amber',
  paid: 'emerald',
  void: 'rose',
}

export function billBadge(status: BillStatus): { tone: StatusTone; label: string } {
  return { tone: TONES[status], label: BILL_STATUS_LABELS[status] }
}

/** "VAT 7.5%" from the rule's "7.5000". */
export const vatRateLabel = (rate: string): string => `VAT ${percentText(rate)}`

/** "Differs by ₦0.40" from a signed difference. */
export const differsByText = (difference: string): string =>
  `Differs by ${moneyText(new Decimal(difference).abs(), 'NGN')}`

/** "3 bills", "1 bill". */
export const billsCount = (count: number): string =>
  `${count.toLocaleString('en-NG')} ${count === 1 ? 'bill' : 'bills'}`
