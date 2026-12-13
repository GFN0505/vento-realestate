import {
  accountTail,
  type Currency,
  Decimal,
  dueDateText,
  moneyText,
  RECEIPT_STATUS_LABELS,
  type ReceiptStatus,
} from '@vento/shared'
import type { StatusTone } from '@/components/status-badge'

/*
 * Finance's words (payments spec *UI copy*): Receipts, Bank accounts, Record receipt and held
 * cash. Say "company", never "entity" (decision 0018). Money always with its currency.
 */

export const RECEIPTS_COPY = {
  title: 'Receipts',
  record: 'Record receipt',
  search: 'Search receipts',
  searchPlaceholder: 'Receipt, buyer, unit or reference',
  empty:
    'No receipts yet. A receipt records money a buyer paid and applies it to their instalments.',
  filteredEmpty: 'No receipts match these filters.',
  clearFilters: 'Clear filters',
  loadError: "Receipts couldn't load. Check your connection and try again.",
  receiptLoadError: "This receipt couldn't load. Check your connection and try again.",
  notFound: "This receipt isn't here. It may be in a company you can't see.",
} as const

export const ACCOUNTS_COPY = {
  title: 'Bank accounts',
  description: 'The accounts buyers pay into. Letters and reminders show them.',
  add: 'Add account',
  save: 'Save account',
  empty:
    'No bank accounts yet. Add the accounts buyers pay into, so letters and reminders show them.',
  archivedEmpty: 'No archived bank accounts.',
  shown: 'Shown on letters and reminders',
  notShown: 'Not on letters',
  showArchived: 'Show archived',
  loadError: "Bank accounts couldn't load. Check your connection and try again.",
  readOnly: 'Only finance can add or change bank accounts. Ask your organization owner.',
} as const

export const RECEIPT_CHIPS = [
  { value: 'all', label: 'All' },
  { value: 'held', label: 'Held for AML review' },
  { value: 'reversed', label: 'Reversed' },
] as const

const STATUS_TONES: Record<ReceiptStatus, StatusTone> = {
  recorded: 'emerald',
  held: 'amber',
  reversed: 'rose',
}

export function receiptBadge(status: ReceiptStatus): { tone: StatusTone; label: string } {
  return { tone: STATUS_TONES[status], label: RECEIPT_STATUS_LABELS[status] }
}

/** "₦184,000,000.00 received this month · 23 receipts". */
export function monthLine(totalNgn: string, count: number, heldNgn = '0.00'): string {
  if (count === 0) return 'Nothing received yet this month'
  const held = new Decimal(heldNgn).gt(0)
    ? `, of which ${moneyText(heldNgn, 'NGN')} held for AML review`
    : ''
  return `${moneyText(totalNgn, 'NGN')} received this month${held} · ${count} ${count === 1 ? 'receipt' : 'receipts'}`
}

/** "≈ ₦24,696,000.00" beside a foreign amount; null for naira. */
export function ngnBeside(currency: Currency, amountNgn: string): string | null {
  return currency === 'NGN' ? null : `≈ ${moneyText(amountNgn, 'NGN')}`
}

/** "Wema Bank ··6789". */
export function accountShort(bankName: string, accountNumber: string): string {
  return `${bankName} ${accountTail(accountNumber)}`
}

/** "12 Dec 2026". */
export const dayText = dueDateText
