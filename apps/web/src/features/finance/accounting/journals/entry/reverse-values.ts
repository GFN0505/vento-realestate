import {
  beforeOriginalMessage,
  dueDateText,
  JOURNAL_DATE_IN_FUTURE_MESSAGE,
  lagosTodayIso,
  reverseEntryInput,
} from '@vento/shared'
import { errorReason } from '@vento/ui/lib/error-data'

/*
 * Reverse journal's checks and where each refusal shows (Finance slice 5 plan §5 "Reverse", §7).
 * The day and the reason are checked here first, with the server's own words; the server's
 * refusals then land on the field they're about, or on the sheet when they're about the entry.
 */

export const PICK_A_DAY = 'Pick the day to date the reversal.'

export type ReverseValues = { on: string; reason: string }
export type ReverseErrors = { on?: string; reason?: string }

export function checkReverse(
  v: ReverseValues,
  entryDate: string,
  today = lagosTodayIso(),
): ReverseErrors {
  const errors: ReverseErrors = {}
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.on)) errors.on = PICK_A_DAY
  else if (v.on > today) errors.on = JOURNAL_DATE_IN_FUTURE_MESSAGE
  else if (v.on < entryDate) errors.on = beforeOriginalMessage(dueDateText(entryDate))
  const reason = reverseEntryInput.shape.reason.safeParse(v.reason)
  if (!reason.success) errors.reason = reason.error.issues[0]?.message
  return errors
}

/** Refusals about the day picked: shown under Date, the cursor there. */
const ON_DATE = new Set(['date_in_future', 'before_original', 'books_locked', 'books_before_start'])
/** Refusals that mean the entry moved on (reversed, or a reversal waits): Send stays off. */
const SETTLED = new Set(['is_reversal', 'already_reversed', 'reversal_waiting'])
/** Refusals about the entry's accounts or company: said on the sheet, fixed elsewhere. */
const ON_ENTRY = new Set([
  ...SETTLED,
  'account_off',
  'account_dimension',
  'control_account',
  'books_not_started',
])

export type ReversePlace = 'date' | 'entry' | 'settled' | 'approval'

/** Where a refusal belongs: under Date, on the reverse sheet, or in the approval sheet itself. */
export function reversePlace(error: unknown): ReversePlace {
  const reason = errorReason(error)
  if (!reason) return 'approval'
  if (ON_DATE.has(reason)) return 'date'
  if (SETTLED.has(reason)) return 'settled'
  if (ON_ENTRY.has(reason)) return 'entry'
  return 'approval'
}
