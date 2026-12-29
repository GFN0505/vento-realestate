import {
  accountTail,
  type Currency,
  Decimal,
  dueDateText,
  moneyText,
  RECEIPT_STATUS_LABELS,
  type ReceiptStatus,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'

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
  description: 'Your companies’ bank accounts. Letters and reminders show the ones you choose.',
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

/**
 * Whether Receipts' days are this month, so its month line describes them: no days picked, or
 * from the 1st of this Lagos month through today or later in it (the overview's link).
 */
export function isThisMonthRange(range: { from?: string; to?: string }, today: string): boolean {
  if (!range.from && !range.to) return true
  const monthStart = `${today.slice(0, 8)}01`
  return (
    range.from === monthStart &&
    (range.to === undefined || (range.to >= today && range.to.slice(0, 7) === today.slice(0, 7)))
  )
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

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/**
 * The days Receipts is narrowed to, as its chip says them: "December 2026" for a whole month,
 * "1–23 Dec 2026", "28 Nov – 3 Dec 2026", "From 1 Dec 2026", "Until 23 Dec 2026".
 */
export function rangeText(from: string | undefined, to: string | undefined): string {
  if (from && !to) return `From ${dueDateText(from)}`
  if (to && !from) return `Until ${dueDateText(to)}`
  if (!from || !to) return ''
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number]
  const [ty, tm, td] = to.split('-').map(Number) as [number, number, number]
  const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate()
  if (fy === ty && fm === tm) {
    if (fd === 1 && td === lastDay) return `${LONG[fm - 1]} ${fy}`
    return fd === td ? dueDateText(from) : `${fd}–${td} ${SHORT[fm - 1]} ${fy}`
  }
  if (fy === ty) return `${fd} ${SHORT[fm - 1]} – ${td} ${SHORT[tm - 1]} ${ty}`
  return `${dueDateText(from)} – ${dueDateText(to)}`
}
