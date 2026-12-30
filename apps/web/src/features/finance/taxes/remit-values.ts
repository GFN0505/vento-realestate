import {
  BILL_DATE_IN_FUTURE_MESSAGE,
  dueDateText,
  type RemitInput,
  type RemitStart,
  remitBeforePeriodMessage,
  remitReferenceMessage,
  WHT_NOTE_MAX,
  WHT_REFERENCE_MAX,
} from '@vento/shared'

/* Record remittance's values, its own checks and what `remit` is sent (plan §2 rules 3–5, 8). */

export type RemitValues = {
  paidOn: string
  collectionAccountId: string
  reference: string
  note: string
}
export type RemitProblems = Partial<Record<keyof RemitValues, string>>

/** Focus order for the first problem. */
export const REMIT_FIELDS = ['paidOn', 'collectionAccountId', 'reference', 'note'] as const

const DAY = /^\d{4}-\d{2}-\d{2}$/

export const startValues = (start: RemitStart, account: string): RemitValues => ({
  paidOn: start.paidOn,
  collectionAccountId: account,
  reference: '',
  note: '',
})

export const remitTouched = (v: RemitValues, initial: RemitValues): boolean =>
  v.reference.trim() !== '' ||
  v.note.trim() !== '' ||
  v.paidOn !== initial.paidOn ||
  v.collectionAccountId !== initial.collectionAccountId

/** Rule 3, as far as the sheet can tell: a day, not after today, not before the first open one. */
export function paidOnProblem(start: RemitStart, paidOn: string): string | null {
  if (!DAY.test(paidOn)) return 'Pick the day the tax office was paid.'
  if (paidOn > start.today) return BILL_DATE_IN_FUTURE_MESSAGE
  const periodStart = `${start.key.month}-01`
  if (paidOn < periodStart) return remitBeforePeriodMessage(periodStart)
  if (paidOn < start.firstDay) {
    return `Date it on or after ${dueDateText(start.firstDay)}: earlier days are in a locked month.`
  }
  return null
}

/** The day the figure is read for: only a day the sheet would accept. */
export const readableDay = (start: RemitStart, paidOn: string): string | undefined =>
  paidOnProblem(start, paidOn) === null ? paidOn : undefined

type Parsed = { ok: true; input: RemitInput } | { ok: false; problems: RemitProblems }

export function parseRemit(start: RemitStart, v: RemitValues, requestKey: string): Parsed {
  const problems: RemitProblems = {}
  const day = paidOnProblem(start, v.paidOn)
  if (day) problems.paidOn = day
  if (!v.collectionAccountId) problems.collectionAccountId = 'Choose the account it was paid from.'
  const reference = v.reference.trim()
  if (!reference) problems.reference = remitReferenceMessage(start.authorityLabel)
  else if (reference.length > WHT_REFERENCE_MAX)
    problems.reference = `Use ${WHT_REFERENCE_MAX} characters or fewer`
  const note = v.note.trim()
  if (note.length > WHT_NOTE_MAX) problems.note = `Use ${WHT_NOTE_MAX} characters or fewer`
  if (Object.keys(problems).length > 0) return { ok: false, problems }
  return {
    ok: true,
    input: {
      ...start.key,
      requestKey,
      paidOn: v.paidOn,
      collectionAccountId: v.collectionAccountId,
      reference,
      ...(note ? { note } : {}),
      expectedAmount: start.amount,
      expectedCount: start.count,
    },
  }
}

/** The field a refusal belongs to, if any. */
export function fieldOfReason(reason: string | null): keyof RemitValues | undefined {
  switch (reason) {
    case 'date_in_future':
    case 'before_period':
    case 'books_locked':
    case 'books_before_start':
    case 'nothing_to_remit':
      return 'paidOn'
    case 'account_unavailable':
      return 'collectionAccountId'
    default:
      return undefined
  }
}

/** Refusals that mean the figure moved: read the sheet's start again. */
export const START_CHANGED = new Set([
  'stale',
  'nothing_to_remit',
  'reversal_waiting',
  'account_unavailable',
])
