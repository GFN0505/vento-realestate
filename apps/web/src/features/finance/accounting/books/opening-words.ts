import {
  dueDateText,
  lagosTodayIso,
  moneyText,
  notBalancedMessage,
  type OpeningRound,
} from '@vento/shared'

/*
 * Opening balances' words (Finance slice 3 plan §8, spec UI copy), shared by the Books settings
 * card and the editor. "Company", never "entity".
 */

export const OPENING_COPY = {
  title: 'Opening balances',
  start: 'Start opening balances',
  continue: 'Continue',
  view: 'View',
  adjust: 'Adjust opening balances',
  notStarted:
    "Start this company's books. Add its balances from your old books, and Vento Real Estate posts everything after.",
  balanced: 'Balanced',
  send: 'Send for approval',
  balance: 'Put the difference on opening balance equity',
  importTb: 'Import trial balance',
  addLine: 'Add line',
  workedOutTitle: 'Worked out by Vento Real Estate',
  workedOutHint: 'From your receipts, refunds and deliveries. These lines can’t be typed.',
  typedTitle: 'From your old books',
  loadError: "The opening balances couldn't load. Check your connection and try again.",
  changeAndSend: 'Change what’s needed and send again.',
  readOnly: 'You can see the opening balances. Only owners, admins and Finance can change them.',
  pickCompany: 'Pick a company in the top bar to see its opening balances.',
} as const

/** A moment as its day in Lagos: "24 Dec 2026". */
const lagosDay = (at: string) => dueDateText(lagosTodayIso(new Date(at)))

/** "1 line", "18 lines". */
export const linesText = (n: number) => (n === 1 ? '1 line' : `${n.toLocaleString('en-NG')} lines`)

/** "Balanced", or "Debits and credits differ by ₦50,000.00." */
export const balanceText = (r: Pick<OpeningRound, 'balanced' | 'totals'>) =>
  r.balanced ? OPENING_COPY.balanced : notBalancedMessage(moneyText(r.totals.difference, 'NGN'))

/** The header's chip: "Balanced", or "Differs by ₦3,500,000.00". */
export const balanceChip = (r: Pick<OpeningRound, 'balanced' | 'totals'>) =>
  r.balanced ? OPENING_COPY.balanced : `Differs by ${moneyText(r.totals.difference, 'NGN')}`

/** "Debits ₦5,500,000.00 · Credits ₦5,500,000.00". */
export const totalsText = (r: Pick<OpeningRound, 'totals'>) =>
  `Debits ${moneyText(r.totals.debits, 'NGN')} · Credits ${moneyText(r.totals.credits, 'NGN')}`

/** "Opening balances at 30 Nov 2026"; an adjustment "Adjust opening balances · 30 Nov 2026". */
export function openingTitle(r: Pick<OpeningRound, 'round' | 'startOn'>): string {
  const on = r.startOn ? dueDateText(r.startOn) : null
  if (r.round === 1) return on ? `Opening balances at ${on}` : 'Opening balances'
  return on ? `Adjust opening balances · ${on}` : 'Adjust opening balances'
}

/** "Posted as JE-0001 on 24 Dec 2026, approved by Tunde Bakare". */
export function postedLine(posted: NonNullable<OpeningRound['posted']>): string {
  return `Posted as ${posted.number} on ${lagosDay(posted.at)}, approved by ${posted.approvedBy}`
}

/** "Sent by Tunde Bakare on 24 Dec 2026". */
export function sentLine(sent: NonNullable<OpeningRound['sent']>): string {
  return `Sent by ${sent.by} on ${lagosDay(sent.at)}`
}

/** The card's state line under "Opening balances". */
export function cardLine(r: OpeningRound): string {
  if (r.status === 'posted' && r.posted) return postedLine(r.posted)
  if (r.status === 'sent' && r.sent) return `Waiting for approval · ${sentLine(r.sent)}`
  const lines = r.typed.length
  if (r.round === 1 && lines === 0) return OPENING_COPY.notStarted
  const what = r.round === 1 ? linesText(lines) : `Adjustment · ${linesText(lines)}`
  return `${what} · ${balanceText(r)}`
}
