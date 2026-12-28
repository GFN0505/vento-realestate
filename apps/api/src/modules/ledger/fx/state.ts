import {
  accountUnusableMessage,
  addDays,
  Decimal,
  isMonthEnd,
  monthEndOf,
  nothingToRevalueMessage,
  notReachedMessage,
  notRevaluableDateMessage,
  REVALUATION_ACCOUNT_OFF_FALLBACK,
  REVALUATION_TOO_LARGE_FALLBACK,
  type RevaluationBlock,
  type RevaluationKind,
  ratesMissingMessage,
  revaluationBeforeBooksMessage,
  revaluationCatchingUpMessage,
  revaluationCatchUpStoppedMessage,
  revaluationLockedMessage,
  revaluationNotStartedMessage,
  revaluationTooLargeMessage,
  startLockedMessage,
} from '@vento/shared'
import { badRequest, conflict } from '@/lib/errors'
import type { WorkedOut } from './figures'

// When a company's date can be revalued (Finance slice 7 plan §2 rule 4, §4 errors, §5 steps 2–3
// and 8; decision 0078), and the refusal for each reason, in the order the page and the post
// check them: the books first (started, catch-up, lock, start, date reached), then the figures
// (a rate missing, a figure too large, an account that can't move, nothing to move). The preview
// returns the reason with its words; the post throws the same words.

export type RevaluationBooks = {
  companyName: string
  /** The last day before the books in Vento Real Estate begin. */
  ledgerStartOn: string | null
  state: 'not_started' | 'sent' | 'posting' | 'stopped' | 'ready'
  lockedThrough: string | null
}

/**
 * The date's kind: the books' start is a `start` run; any other month-end a `month_end` one. A
 * day that is neither is BAD_REQUEST `not_revaluable_date`.
 */
export function kindOf(on: string, ledgerStartOn: string | null): RevaluationKind {
  if (ledgerStartOn !== null && on === ledgerStartOn) return 'start'
  if (isMonthEnd(on)) return 'month_end'
  throw badRequest('not_revaluable_date', notRevaluableDateMessage(ledgerStartOn))
}

/** Why the books can't take this run now, or null. */
export function booksBlock(
  b: RevaluationBooks,
  kind: RevaluationKind,
  on: string,
  today: string,
): RevaluationBlock | null {
  if (b.state === 'not_started' || b.state === 'sent') return 'not_started'
  if (b.state === 'stopped') return 'stopped'
  if (b.state === 'posting') return 'posting'
  if (kind === 'start') return b.lockedThrough !== null ? 'start_locked' : null
  if (b.lockedThrough !== null && on <= b.lockedThrough) return 'locked'
  if (b.ledgerStartOn === null || on <= b.ledgerStartOn) return 'before_books'
  if (on > today) return 'not_reached'
  return null
}

/** Why the figures can't post, or null. */
export function figuresBlock(w: WorkedOut): RevaluationBlock | null {
  if (w.missing.length > 0) return 'rate_missing'
  if (w.tooLarge) return 'too_large'
  if (w.unusable) return 'account_unusable'
  if (w.changed === 0) return 'nothing'
  return null
}

/** The refusal for `block`, in the words the page shows under its footer. */
export function refusal(
  block: RevaluationBlock,
  b: RevaluationBooks,
  on: string,
  w: WorkedOut | null,
) {
  const company = b.companyName
  const firstDay = b.ledgerStartOn ? addDays(b.ledgerStartOn, 1) : on
  switch (block) {
    case 'not_started':
      return conflict('books_not_started', revaluationNotStartedMessage(company))
    case 'posting':
      return conflict('catching_up', revaluationCatchingUpMessage(company, firstDay))
    case 'stopped':
      return conflict('catch_up_stopped', revaluationCatchUpStoppedMessage(company, firstDay))
    case 'locked':
      return conflict('books_locked', revaluationLockedMessage(company, on))
    case 'before_books':
      return conflict(
        'before_books',
        revaluationBeforeBooksMessage(company, firstDay, monthEndOf(firstDay)),
      )
    case 'not_reached':
      return conflict('not_reached', notReachedMessage(on))
    case 'start_locked':
      return conflict('start_locked', startLockedMessage(company, b.lockedThrough ?? on, firstDay))
    case 'rate_missing':
      return conflict('rate_missing', ratesMissingMessage(w?.missing ?? [], on))
    case 'too_large': {
      const u = w?.tooLarge
      return badRequest(
        'amount_too_large',
        u ? revaluationTooLargeMessage(nameOf(u), u.currency) : REVALUATION_TOO_LARGE_FALLBACK,
      )
    }
    case 'account_unusable': {
      const u = w?.unusable
      if (!u) return conflict('account_unusable', REVALUATION_ACCOUNT_OFF_FALLBACK)
      const state = u.archived ? 'archived' : 'off'
      const held = new Decimal(u.balance).abs().toFixed(2)
      return conflict(
        'account_unusable',
        accountUnusableMessage(nameOf(u), held, u.currency, state),
      )
    }
    case 'nothing':
      return conflict('nothing_to_revalue', nothingToRevalueMessage(on))
  }
}

/** A bank account by its own name ("Bank: Access GBP ··4410"); a sale's unit by its label. */
export const nameOf = (u: {
  collectionAccountId: string | null
  accountName: string
  label: string
}) => (u.collectionAccountId ? u.accountName : u.label)
