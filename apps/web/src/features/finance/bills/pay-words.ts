import {
  type BillPayment,
  type BillPaymentWhtLine,
  Decimal,
  moneyText,
  SETTLE_ZERO_MESSAGE,
  toMoneyString,
  whtKeptBackText,
  whtNoteWarns,
} from '@vento/shared'
import { compactNaira } from '@/features/projects/costs/money-words'

/*
 * Bill payments' words on screen (Finance slice 9 plan §7; ux-writing). The refusals, notes and
 * toasts are the server's (`@vento/shared` bill-payment-words), so the sheet and a refusal from
 * `pay` read the same. Figures are passed in: no rate or limit is written here.
 */

export const PAY_COPY = {
  record: 'Record payment',
  reverse: 'Reverse payment',
  settleLabel: 'Amount of the bill to settle',
  paidOn: 'Paid on',
  from: 'From account',
  reference: 'Reference (optional)',
  referenceHint: 'The bank’s transfer reference',
  note: 'Note (optional)',
  addNote: 'Add a note',
  pay: 'Pay',
  noWht: 'No WHT on this payment',
  enterAmount: 'Enter an amount to see the WHT kept back.',
  working: 'Working out WHT…',
  previewError: 'WHT couldn’t be worked out. Check your connection and try again.',
  showLines: 'Show lines',
  hideLines: 'Hide lines',
  offline: 'You’re offline. Pay when you’re back online; what you typed stays.',
  startError: 'This payment couldn’t open. Check your connection and try again.',
  stale:
    'The bill changed since this opened. The figures now show the latest: check them, then pay again.',
  payments: 'Payments',
  afterPayment: 'After payment',
  reverseOffline: 'You’re offline. Send it when you’re back online.',
  sendReverse: 'Send for approval',
  notRecorded: 'This payment couldn’t be recorded. Close the sheet and try again.',
  addTin: 'Add their tax ID',
} as const

const ngn = (amount: string | Decimal) => moneyText(amount, 'NGN')

/** "Wema ··6789 · ₦612.5m": the account and what the books show in it. */
export const accountOptionText = (a: { label: string; balance: string | null }): string =>
  a.balance === null ? a.label : `${a.label} · ${compactNaira(a.balance)}`

/** "Pay ₦20,678,000.00 from the bank". */
export const fromBankText = (bank: string): string => `Pay ${ngn(bank)} from the bank`

/** The button: "Pay ₦20,678,000.00". */
export const payButtonText = (bank: string | null): string =>
  bank === null ? PAY_COPY.pay : `${PAY_COPY.pay} ${ngn(bank)}`

export type WhtGroup = { key: string; text: string; to: string; amount: string }

/**
 * One line per category, rate and tax office, summed: "WHT 2% · supply of goods: ₦392,000.00 kept
 * back" · "to the NRS". Exempt lines and lines with nothing kept back say nothing here: the
 * notes say why.
 */
export function whtGroups(lines: readonly BillPaymentWhtLine[]): WhtGroup[] {
  const groups = new Map<string, { line: BillPaymentWhtLine; amount: Decimal }>()
  for (const l of lines) {
    if (l.rate === null || l.exemption !== null || new Decimal(l.amount).isZero()) continue
    const key = `${l.category}|${l.rate}|${l.authority?.label ?? ''}`
    const was = groups.get(key)
    groups.set(key, { line: l, amount: (was?.amount ?? new Decimal(0)).plus(l.amount) })
  }
  return [...groups.entries()].map(([key, { line, amount }]) => ({
    key,
    text: whtKeptBackText(line.rate ?? '0', line.category, toMoneyString(amount)),
    to: line.authority ? `to the ${line.authority.label}` : '',
    amount: toMoneyString(amount),
  }))
}

/**
 * A note that warns (amber): no TIN on file, or a payment that takes the month past the small
 * company's limit. The others (a declared small supplier, a small paying company) inform. The
 * openings are the shared words' own (`WHT_WARNING_NOTE_OPENINGS`).
 */
export const noteWarns = whtNoteWarns

/** A no-TIN note, which links to the vendor's tax details (plan §7). */
export const isNoTinNote = (note: string): boolean =>
  note.startsWith('No TIN:') || note.startsWith('No tax ID:')

/** Under the WHT block until the amount and day can be read: what to fix to see it. */
export function whtIdleText(p: { settle: string | null; paidOn: string | null; left: string }) {
  if (p.paidOn) return 'Fix the date to see the WHT kept back.'
  if (p.settle && p.settle !== SETTLE_ZERO_MESSAGE)
    return `Enter ${ngn(p.left)} or less to see the WHT.`
  return PAY_COPY.enterAmount
}

/** "12 Dec 2026 · Wema ··6789 · ref 0045219877". */
export function paymentLine(p: BillPayment, day: string): string {
  return [day, p.account, ...(p.reference ? [`ref ${p.reference}`] : [])].join(' · ')
}

/** Who WHT is owed to, once: "the NRS", "Ogun State IRS", or "the NRS and Ogun State IRS". */
export function owedToText(labels: readonly string[]): string {
  const named = [...new Set(labels)].map((l) => (l === 'NRS' ? 'the NRS' : l))
  if (named.length <= 1) return named[0] ?? 'the NRS'
  return `${named.slice(0, -1).join(', ')} and ${named.at(-1)}`
}

/**
 * What reversing does (decision 0084): nothing until someone else approves; then what was
 * settled goes back on what is owed to the vendor, the WHT comes off what is owed to the tax
 * office, and the entry is reversed on the day of the approval.
 */
export function reverseConsequence(p: BillPayment, vendor: string): string {
  const back = `${ngn(p.settled)} goes back on what you owe ${vendor}`
  const offices = p.whtLines.flatMap((l) => (l.authority ? [l.authority.label] : []))
  const wht = new Decimal(p.wht).isZero()
    ? ''
    : `, ${ngn(p.wht)} WHT comes off what is owed to ${owedToText(offices)}`
  const entry = p.entry ? `, and ${p.entry.number} is reversed on that date` : ''
  return `Nothing changes until someone else approves. Then ${back}${wht}${entry}.`
}

/** The bill page's after-payment line: "WHT ₦392,000.00 kept back · owed to the NRS by …". */
export function afterPaymentText(payments: readonly BillPayment[], company: string) {
  const live = payments.filter((p) => p.reversal?.state !== 'reversed')
  const wht = live.reduce((sum, p) => sum.plus(p.wht), new Decimal(0))
  if (wht.isZero()) return null
  const offices = live.flatMap((p) =>
    p.whtLines.flatMap((l) =>
      l.authority && !new Decimal(l.amount).isZero() ? [l.authority.label] : [],
    ),
  )
  return {
    title: `WHT ${ngn(wht)} kept back`,
    detail: `Owed to ${owedToText(offices)} by ${company}`,
  }
}
