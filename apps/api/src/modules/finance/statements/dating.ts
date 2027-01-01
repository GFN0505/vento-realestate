import { addDays, dueDateText, lineMovedWords, monthLabel } from '@vento/shared'
import { matchDay } from '@/modules/finance/paystack/money/match-preview'
import type { Books } from '@/modules/ledger/seam'

// Dating a receipt from a line (Finance slice 14 plan §2 rule 8; decision 0094; owner §13 Q2):
// the first open day on or after the latest of the line's day and the sale's start, so a line in
// a locked month is dated the first open day and says why. With the books not started it keeps
// the line's day and the catch-up posts it.

export function lineReceiptDay(books: Books | null, lineOn: string, subscribedOn: string): string {
  return matchDay(books, lineOn, subscribedOn)
}

/** "Paid into Wema ··6789 on 28 Oct 2026 · dated 1 Nov 2026 because October 2026 is locked". */
export function lineMoved(
  books: Pick<Books, 'lockedThrough'> | null,
  account: string,
  lineOn: string,
  postedOn: string,
  subscribedOn?: string,
): string | null {
  if (postedOn === lineOn) return null
  let because: string | null = null
  if (books?.lockedThrough && postedOn === addDays(books.lockedThrough, 1)) {
    because = `${monthLabel(books.lockedThrough)} is locked`
  } else if (subscribedOn && postedOn === subscribedOn) {
    because = `the sale began on ${dueDateText(subscribedOn)}`
  } else {
    because = `the books start on ${dueDateText(postedOn)}`
  }
  return lineMovedWords(account, lineOn, postedOn, because)
}
