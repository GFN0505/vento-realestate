import { addDays, type CallOutcome, logCallInput, PROMISE_MAX_DAYS } from '@vento/shared'

/** A promise date runs from today to 30 days ahead in Lagos; the sheet offers a week ahead. */
export function promiseWindow(today: string) {
  return {
    min: today,
    max: addDays(today, PROMISE_MAX_DAYS),
    suggested: addDays(today, 7),
  }
}

export type CallDraft = { outcome: CallOutcome | ''; promiseOn: string; note: string }
export type CallProblems = { outcome?: string; promiseOn?: string; note?: string }

/**
 * Checks the sheet with the shared schema (the server checks again), in the sheet's words: the
 * fields' problems, or the input to send. The promise date goes only with *Promised to pay*.
 */
export function checkCall(
  subscriptionId: string,
  draft: CallDraft,
):
  | { ok: true; input: ReturnType<typeof logCallInput.parse> }
  | { ok: false; problems: CallProblems } {
  if (draft.outcome === '') return { ok: false, problems: { outcome: 'Pick what happened' } }
  const parsed = logCallInput.safeParse({
    subscriptionId,
    outcome: draft.outcome,
    note: draft.note,
    promiseOn: draft.outcome === 'promised_to_pay' ? draft.promiseOn || undefined : undefined,
  })
  if (parsed.success) return { ok: true, input: parsed.data }
  const problems: CallProblems = {}
  for (const issue of parsed.error.issues) {
    const field = issue.path[0]
    if (field === 'promiseOn' || field === 'note') problems[field] ??= issue.message
  }
  return { ok: false, problems }
}
