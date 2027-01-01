import {
  accountTail,
  dueDateText,
  moneyText,
  NOT_SEEN_REASON_WORDS,
  type TransferNoticeRow,
  type TransferNoticeStatus,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'

/*
 * Transfers to check's words (three ways to get paid B4, plan §4 "Telling Finance" and "Not in
 * the bank", §10). A notice never says paid: the buyer *says* they sent it; only Finance, looking
 * in the bank, records the receipt. "Company", never "entity".
 */

export const TRANSFERS_COPY = {
  title: 'Transfers to check',
  statusLabel: 'Show',
  back: 'Receipts',
  waitingWhat:
    'Buyers who say they sent a bank transfer. Look in the bank, then record the receipt.',
  receivedWhat: 'Transfers recorded as receipts.',
  notSeenWhat: 'Transfers you marked not in the bank. Record the receipt if the money turns up.',
  waitingEmpty: 'No transfers to check. Buyers tell you here when they pay into your bank account.',
  receivedEmpty: 'No transfers recorded from here yet.',
  notSeenEmpty: 'No transfers marked not in the bank.',
  loadError: 'Transfers to check couldn’t load. Check your connection and try again.',
  itemError: 'This transfer couldn’t load.',
  itemGone: 'This transfer isn’t here any more. It may be in another company.',
  close: 'Close',
  recordReceipt: 'Record receipt',
  notInBank: 'Not in the bank',
  sentOn: 'Sent on',
  told: 'Told us',
  reference: 'Bank reference',
  referenceHint: 'as the buyer typed it',
  noReference: 'None given',
  shownHeading: 'The bank details the buyer saw',
  shownChanged: 'Shown details changed',
  shownChangedLong:
    'The bank details changed between the buyer seeing them and telling you. Check the account they paid into.',
  proof: 'Their bank’s receipt',
  download: 'Download',
  downloading: 'Downloading…',
  proofNote: 'A file from the buyer. It doesn’t confirm payment: look in the bank.',
  stale: 'Over 3 days',
  /** The reason picker. */
  reasonLabel: 'What to tell the buyer',
  noteLabel: 'Note for Finance (optional)',
  noteHint: 'Only your team sees this. It isn’t emailed.',
  markNotSeen: 'Mark not in the bank',
  marking: 'Marking…',
  cancel: 'Cancel',
  markedToast: 'Marked not in the bank',
  closedByOther: 'Someone else already checked this transfer.',
  /** Over the amount: a notice is a claim, not money. */
  saysSent: 'Says they sent',
  noteFor: 'Note for Finance:',
  linesHeading: 'On an imported statement',
  linesHint: 'It may be the same money. Check before you match it.',
  noticeHeading: 'A buyer told us about this',
  noticeHint: 'Check it’s the same money before you match it. Matching it closes their transfer.',
  openNotice: 'Open transfer',
} as const

export const TRANSFER_STATUS_CHIPS = [
  { value: 'waiting', label: 'Waiting' },
  { value: 'received', label: 'Received' },
  { value: 'not_seen', label: 'Not in the bank' },
] as const satisfies readonly { value: TransferNoticeStatus; label: string }[]

export const viewWords = (s: TransferNoticeStatus) =>
  s === 'received'
    ? { what: TRANSFERS_COPY.receivedWhat, empty: TRANSFERS_COPY.receivedEmpty }
    : s === 'not_seen'
      ? { what: TRANSFERS_COPY.notSeenWhat, empty: TRANSFERS_COPY.notSeenEmpty }
      : { what: TRANSFERS_COPY.waitingWhat, empty: TRANSFERS_COPY.waitingEmpty }

/** Amber once it has waited over 3 days; a received one emerald; not in the bank slate. */
export function noticeTone(r: Pick<TransferNoticeRow, 'status' | 'stale'>): StatusTone {
  if (r.status === 'received') return 'emerald'
  if (r.status === 'not_seen') return 'slate'
  return r.stale ? 'amber' : 'blue'
}

export function noticeLabel(r: Pick<TransferNoticeRow, 'status' | 'stale'>): string {
  if (r.status === 'received') return 'Received'
  if (r.status === 'not_seen') return TRANSFERS_COPY.notInBank
  return r.stale ? 'Waiting over 3 days' : 'Waiting'
}

/** "₦2,479,167.00 · 30 Dec 2026 · Adaeze Okonkwo": each row's button names its notice. */
export const rowName = (r: TransferNoticeRow) =>
  [moneyText(r.amount, r.currency), dueDateText(r.sentOn), r.subscription.buyerName].join(' · ')

/** "SUB-0142 · A-14, Victoria Gardens Phase 2". */
export const saleLine = (r: TransferNoticeRow) =>
  `${r.subscription.number} · ${r.subscription.unitNumber}, ${r.subscription.projectName}`

/** What became of it: "RCT-0207 · by Aisha Bello · 2 Jan 2027", or the reason it wasn't seen. */
export function outcomeText(r: TransferNoticeRow): string | null {
  const when = r.closedAt ? ` · ${formatDate(r.closedAt)}` : ''
  const by = r.closedBy ? ` · by ${r.closedBy}` : ''
  if (r.status === 'received' && r.receipt) return `${r.receipt.number}${by}${when}`
  if (r.status === 'not_seen' && r.reason)
    return `${NOT_SEEN_REASON_WORDS[r.reason].label}${by}${when}`
  return null
}

/** "Told us 2 Jan 2027": when the buyer pressed, on a waiting row. */
export const toldText = (createdAt: string) => `${TRANSFERS_COPY.told} ${formatDate(createdAt)}`

/** The sheet's title: the buyer ("Adaeze Okonkwo"); the amount sits under "Says they sent". */
export const noticeTitle = (r: TransferNoticeRow) => r.subscription.buyerName

/** "Wema Bank ··6789". */
export const accountWords = (a: { bankName: string; accountNumber: string }) =>
  `${a.bankName} ${accountTail(a.accountNumber)}`

/** The line's side of the suggestion: "Adaeze says they sent ₦2,479,167.00 on 30 Dec 2026". */
export const toldAbout = (r: TransferNoticeRow) =>
  `${r.subscription.buyerName.split(' ')[0]} says they sent ${moneyText(r.amount, r.currency)} on ${dueDateText(r.sentOn)}`

/** The notice's side: "A ₦2,479,167.00 credit on 31 Dec 2026 into Wema Bank ··6789". */
export const lineAbout = (l: {
  amount: string
  currency: TransferNoticeRow['currency']
  lineOn: string
  account: { label: string }
}) =>
  `A ${moneyText(l.amount, l.currency)} credit on ${dueDateText(l.lineOn)} into ${l.account.label}`
