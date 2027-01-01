import { type CheckLink, type CloseCheck, monthLabel, revalueAtText } from '@vento/shared'

// The checklist items' own words (split from close-words).

/** Done revaluation: the run is there to read, not to do. */
export const OPEN_REVALUATION = 'Open revaluation'

/** The words on each item's link to where it's fixed (a done revaluation opens its page). */
export function checkLinkText(link: CheckLink, state?: CloseCheck['state']): string {
  switch (link.kind) {
    case 'held_receipts':
      return 'Open held receipts'
    case 'account_ledger':
      return `Open ${link.accountCode} ledger`
    case 'between_companies':
      return 'Open Between companies'
    case 'opening_balances':
      return 'Open opening balances'
    case 'revaluation':
      return state === 'done' ? OPEN_REVALUATION : revalueAtText(link.on)
    case 'bills':
      return 'Open bills to pay'
    case 'purchase_order':
      return `Open ${link.reference}`
    case 'taxes':
      // The month it opens on: the first overdue one, else the span's last (Finance slice 10).
      return `Open ${monthLabel(`${link.month}-01`)} in Taxes`
    case 'unmatched':
      return 'Open Unmatched money in'
    case 'paystack_settlements':
      return 'Open Paystack settlements'
    case 'bank_statement':
      return 'Open the bank statement'
  }
}

/** Open items first, then the ones that can't be answered, then done; the API's order within. */
export function orderedChecks(items: readonly CloseCheck[]): CloseCheck[] {
  const rank = { open: 0, unchecked: 1, done: 2 } as const
  return [...items].sort((a, b) => rank[a.state] - rank[b.state])
}

/** "Done", "Open", "Can't check" for a screen reader beside the icon. */
export const CHECK_STATE_TEXT = { done: 'Done', open: 'Open', unchecked: "Can't check" } as const
