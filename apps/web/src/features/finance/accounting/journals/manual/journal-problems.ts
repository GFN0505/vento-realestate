import { ORPCError } from '@orpc/client'
import type { DraftProblem, JournalField } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { dataString, errorReason } from '@vento/ui/lib/error-data'
import {
  FORM_FIELDS,
  type JournalProblems,
  journalFieldId,
  LINE_ORDER,
  lineFormId,
  NO_PROBLEMS,
} from './journal-values'

/*
 * The server's refusals said at their field (plan §4: line refusals carry `{ position, field }`).
 * Position counts the lines that were sent, from 1, so `keys` maps it back to the line on screen.
 * Anything without a field the sheet shows goes above the buttons instead.
 */

/**
 * A line field's key in the sheet, for each field the server names. The bill fields (Finance
 * slice 8) never come back from a journal, so they have no place here.
 */
const LINE_FIELD: Readonly<Partial<Record<JournalField, string | null>>> = {
  account: 'accountId',
  amount: 'amount',
  project: 'projectId',
  counterparty: 'counterpartyEntityId',
  rate: 'fx.rate',
  reason: null,
  date: null,
}

/** Refusals whose words belong under another field than the one the server names. */
const REASON_LINE_FIELD: Readonly<Record<string, string>> = {
  fx_after_date: 'fx.date',
  // The other company isn't shown on an account that doesn't take one: say it at the account.
  counterparty_not_taken: 'accountId',
  // A bank parent (1100, 1150) arrives as `code`: the account picked is what to change.
  bank_parent: 'accountId',
}

function placed(
  position: number | null,
  field: JournalField,
  message: string,
  keys: readonly string[],
  reason: string | null = null,
): JournalProblems | null {
  if (position === null) {
    if (field === 'date') return { form: { entryOn: message }, lines: {} }
    if (field === 'reason') return { form: { reason: message }, lines: {} }
    return null
  }
  const key = keys[position - 1]
  const lineField = (reason && REASON_LINE_FIELD[reason]) ?? LINE_FIELD[field]
  if (!key || !lineField) return null
  return { form: {}, lines: { [key]: { [lineField]: message } } }
}

function positionOf(error: unknown): number | null {
  if (!(error instanceof ORPCError)) return null
  const value: unknown = (error.data as Record<string, unknown> | undefined)?.position
  return typeof value === 'number' ? value : null
}

const FIELDS = new Set<string>([
  'account',
  'amount',
  'project',
  'counterparty',
  'rate',
  'reason',
  'date',
])

/** A refusal under its field, or null when it belongs above the buttons. */
export function serverProblem(error: unknown, keys: readonly string[]): JournalProblems | null {
  // `code` (a bank parent) names the account by its code: it sits where the account is picked.
  const named = dataString(error, 'field')
  const field = named === 'code' ? 'account' : named
  if (!field || !FIELDS.has(field)) return null
  return placed(
    positionOf(error),
    field as JournalField,
    apiErrorMessage(error),
    keys,
    errorReason(error),
  )
}

/**
 * What would stop a saved draft being sent, read with it (an account archived since, a detail
 * now required, a reason missing). Unbalanced and too few lines are the foot's to say.
 */
export function draftProblems(
  problems: readonly DraftProblem[],
  keys: readonly string[],
): JournalProblems {
  const out: JournalProblems = { form: {}, lines: {} }
  for (const p of problems) {
    const one = placed(p.position, p.field, p.message, keys)
    if (!one) continue
    Object.assign(out.form, one.form)
    for (const [key, fields] of Object.entries(one.lines)) {
      out.lines[key] = { ...out.lines[key], ...fields }
    }
  }
  return out
}

/** The first field with a problem, in screen order: the journal's fields, then each line's. */
export function firstProblemId(
  problems: JournalProblems,
  lineKeys: readonly string[],
): string | null {
  const form = FORM_FIELDS.find((f) => problems.form[f])
  if (form) return journalFieldId(form)
  for (const key of lineKeys) {
    const fields = problems.lines[key]
    const field = fields && LINE_ORDER.find((f) => fields[f])
    if (field) return `${lineFormId(key)}-${field}`
  }
  return problems.form.reason ? journalFieldId('reason') : null
}

/** Focus (and scroll to) the first problem once the fields it opened have rendered. */
export function focusProblem(problems: JournalProblems, lineKeys: readonly string[]) {
  const id = firstProblemId(problems, lineKeys)
  if (!id) return
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const el = document.getElementById(id)
      el?.scrollIntoView({ block: 'center' })
      el?.focus({ preventScroll: true })
    }),
  )
}

export const hasProblems = (p: JournalProblems): boolean =>
  p !== NO_PROBLEMS &&
  (Object.keys(p.form).length > 0 || Object.values(p.lines).some((f) => Object.keys(f).length > 0))
