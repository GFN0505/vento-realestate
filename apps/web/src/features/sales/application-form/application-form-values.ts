import {
  APPLICATION_QUESTION_LABELS,
  APPLICATION_QUESTIONS,
  type ApplicationForm,
  type ApplicationFormDraft,
  type ApplicationQuestions,
  applicationFormDraft,
} from '@vento/shared'
import { type Issues, problemsOf } from '../form-parts'

/*
 * The application form settings' values: the five switches, the intro and the declaration as
 * typed. The shared schema trims and says what's wrong; nothing is lost on a refusal.
 */

export type FormValues = {
  questions: ApplicationQuestions
  intro: string
  declaration: string
}

export type FormField = 'intro' | 'declaration'
export const FORM_FIELD_ORDER: readonly FormField[] = ['intro', 'declaration']

export function valuesFrom(form: ApplicationForm): FormValues {
  return { questions: form.questions, intro: form.intro ?? '', declaration: form.declaration }
}

export function sameValues(a: FormValues, b: FormValues): boolean {
  return (
    APPLICATION_QUESTIONS.every((q) => a.questions[q] === b.questions[q]) &&
    a.intro.trim() === b.intro.trim() &&
    a.declaration.trim() === b.declaration.trim()
  )
}

/** What Save, Preview and Preview PDF send. */
export const draftOf = (v: FormValues): ApplicationFormDraft => ({
  questions: { ...v.questions },
  intro: v.intro,
  declaration: v.declaration,
})

export type ParsedForm =
  | { ok: true; draft: ApplicationFormDraft }
  | { ok: false; problems: Partial<Record<FormField, string>> }

export function parseForm(v: FormValues): ParsedForm {
  const draft = draftOf(v)
  const result = applicationFormDraft.safeParse(draft)
  if (result.success) return { ok: true, draft }
  const problems = problemsOf(result.error as Issues)
  return {
    ok: false,
    problems: { intro: problems.intro, declaration: problems.declaration },
  }
}

/** One field's problem, for checking on blur. */
export function fieldProblem(field: FormField, v: FormValues): string | null {
  const parsed = parseForm(v)
  return parsed.ok ? null : (parsed.problems[field] ?? null)
}

/** What someone else saved that differs from this draft: their switches and their words. */
export type FormDifferences = {
  /** "Next of kin is on in theirs" — one line per switch that differs. */
  questions: string[]
  /** Their text, when it differs from the draft's ('' when theirs is blank). */
  intro: string | null
  declaration: string | null
}

export function formDifferences(mine: FormValues, theirs: FormValues): FormDifferences {
  return {
    questions: APPLICATION_QUESTIONS.filter((q) => mine.questions[q] !== theirs.questions[q]).map(
      (q) => `${APPLICATION_QUESTION_LABELS[q]} is ${theirs.questions[q] ? 'on' : 'off'} in theirs`,
    ),
    intro: mine.intro.trim() === theirs.intro.trim() ? null : theirs.intro.trim(),
    declaration:
      mine.declaration.trim() === theirs.declaration.trim() ? null : theirs.declaration.trim(),
  }
}
