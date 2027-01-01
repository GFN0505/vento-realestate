import {
  dueDateText,
  type MatchPreview,
  moneyText,
  NOTE_HINT,
  type UnmatchedReason,
} from '@vento/shared'

/*
 * The match panel's words (Finance slice 13 plan §7; decision 0093). The refusals are the API's.
 * Kept pure, so they're tested without rendering.
 */

export const MATCH_COPY = {
  title: 'Match to a sale',
  findBuyer: 'Find buyer',
  change: 'Change',
  noMatch: (q: string) =>
    `No open naira sale in this company matches “${q}”. Try the buyer's name, phone, unit or SUB number.`,
  saleGone: "This sale can't be opened. Pick another.",
  saleError: "This sale can't be opened.",
  previewError: "The allocation couldn't load. Check your connection and try again.",
  leave: 'Leave for later',
  notBuyer: 'Not buyer money',
  noteLabel: 'Note',
  noteHint: NOTE_HINT,
  saveNote: 'Save note',
  cancel: 'Cancel',
  noteSaved: 'Note saved. It stays in the queue.',
  closeForeign: 'Close · refunded in Paystack',
  closeTitle: 'Refunded in Paystack?',
  closeWhat:
    'Vento Real Estate takes naira only through Paystack. Once you have refunded it in Paystack, close it here with a note. Closing is final. It posts nothing.',
  closeButton: 'Close payment',
  closed: 'Closed as refunded in Paystack',
  openReceipt: 'Open receipt',
  pickSale: 'Pick a sale to see where the money goes.',
} as const

/** "Match and issue receipt ₦2,479,167.00". */
export const matchButton = (amount: string) => `Match and issue receipt ${moneyText(amount, 'NGN')}`

/** "RCT-0212 issued to Adaeze Okonkwo · emailed to a•••@gmail.com". */
export function issuedText(number: string, buyer: string | null, emailTo: string | null): string {
  const to = buyer ? `${number} issued to ${buyer}` : `${number} issued`
  return emailTo ? `${to} · emailed to ${emailTo}` : to
}

/** Payer and narration, as Paystack gave them, under Find buyer. */
export function paystackSaidText(payer: string | null, narration: string | null): string | null {
  const parts = [payer, narration && `“${narration}”`].filter(Boolean)
  return parts.length ? `Paystack says: ${parts.join(' · ')}` : null
}

/** Why a matched receipt is dated after the day Paystack was paid (plan §2 rule 9). */
function whyLater(reason: UnmatchedReason): string {
  if (reason === 'books_locked') return 'the first day after the locked month'
  if (reason === 'before_books_start') return 'the first day of the books'
  return 'when the money reached the books'
}

/**
 * Under the allocation (plan §7): "Moves ₦2,479,167.00 from suspense to Adaeze Okonkwo's money
 * held · dated 5 Dec 2026", and when that isn't the day Paystack was paid, why.
 */
export function postingLines(
  p: Pick<MatchPreview, 'postsFrom' | 'receivedOn' | 'paidOn'>,
  amount: string,
  buyer: string | null,
  reason: UnmatchedReason,
): string[] {
  const money = moneyText(amount, 'NGN')
  const held = buyer ? `${buyer}'s money held` : 'buyer money held'
  const dated = `dated ${dueDateText(p.receivedOn)}`
  const lines =
    p.postsFrom === 'suspense'
      ? [`Moves ${money} from suspense to ${held} · ${dated}`]
      : p.postsFrom === 'opening_equity'
        ? [
            `Moves ${money} from opening balance equity to ${held} · ${dated}. Your accountant moves it from there.`,
          ]
        : [`Posts to the books once they start · ${dated}. The receipt is issued now.`]
  if (p.paidOn !== p.receivedOn) {
    lines.push(
      `Receipt dated ${dueDateText(p.receivedOn)}, ${whyLater(reason)}. Paid ${dueDateText(p.paidOn)} through Paystack.`,
    )
  }
  return lines
}
