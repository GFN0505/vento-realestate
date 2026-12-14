import {
  type ApplicationCheckRules,
  type ApplicationFieldKey,
  type ApplicationValues,
  applicableFields,
  checkApplicationField,
} from '@vento/shared'
import { $, $$ } from './dom'

// Reading the form's answers and showing a field's error in place (design §2 "Validation and
// errors"): the same pure checks the server runs, under the field, its control marked invalid and
// described by the message. Nothing above a field moves.

export type Held = { idScanFile: File | null; cacFile: File | null }

/** The answers as the server will read them, files as "yes" when held (the checks need presence). */
export function readValues(form: HTMLFormElement, held: Held): ApplicationValues {
  const out: Record<string, string> = {}
  for (const control of Array.from(form.elements)) {
    if (
      !(
        control instanceof HTMLInputElement ||
        control instanceof HTMLSelectElement ||
        control instanceof HTMLTextAreaElement
      )
    )
      continue
    if (!control.name || control.type === 'file') continue
    if (
      control instanceof HTMLInputElement &&
      (control.type === 'radio' || control.type === 'checkbox')
    ) {
      if (control.checked) out[control.name] = control.type === 'checkbox' ? 'on' : control.value
      continue
    }
    out[control.name] = control.value
  }
  out.idScanFile = held.idScanFile ? 'yes' : ''
  out.cacFile = held.cacFile ? 'yes' : ''
  return out
}

/** Which optional questions this company asks, read from the fields the server drew. */
export function rulesFor(form: HTMLFormElement): ApplicationCheckRules {
  const has = (name: string) => form.elements.namedItem(name) !== null
  const interest = $<HTMLSelectElement>('#interest', form)
  const option = interest?.selectedOptions[0]
  return {
    questions: {
      nextOfKin: has('nextOfKinName'),
      employer: has('employerName'),
      preferredContact: has('preferredContact'),
      heardFrom: has('heardFrom'),
      jointApplicant: has('jointName'),
    },
    // The server marks the homes that don't need it; "not sure" and any other do.
    sourceOfFundsRequired: !option?.hasAttribute('data-nosof'),
    today: $<HTMLInputElement>('#idExpiresOn', form)?.min ?? new Date().toISOString().slice(0, 10),
  }
}

/** The controls that carry a field's invalid mark (a radio group's every row). */
function controlsOf(form: HTMLFormElement, key: string): HTMLElement[] {
  const named = $$<HTMLElement>(`[name="${key}"]`, form).filter(
    (c) => c.getAttribute('type') !== 'hidden',
  )
  return named.length > 0 ? named : $$(`#${key}`, form)
}

export function showError(form: HTMLFormElement, key: string, message: string | null): void {
  const line = $(`#${key}-err`, form)
  if (line) {
    const words = line.querySelector('span')
    if (words) words.textContent = message ?? ''
    line.hidden = message === null
  }
  for (const control of controlsOf(form, key)) {
    if (message) control.setAttribute('aria-invalid', 'true')
    else control.removeAttribute('aria-invalid')
  }
}

/** The step (fieldset) a field sits in. */
export const stepOf = (form: HTMLFormElement, key: string): HTMLFieldSetElement | null =>
  $(`#f-${key}`, form)?.closest<HTMLFieldSetElement>('fieldset.step') ?? null

/** Checks the applicable fields of one step (or all), shows each result, returns the first wrong. */
export function checkFields(
  form: HTMLFormElement,
  held: Held,
  within: HTMLFieldSetElement | null,
): ApplicationFieldKey | null {
  const values = readValues(form, held)
  const rules = rulesFor(form)
  let first: ApplicationFieldKey | null = null
  for (const key of applicableFields(values, rules)) {
    if (within && stepOf(form, key) !== within) continue
    const problem = checkApplicationField(key, values, rules)
    showError(form, key, problem)
    if (problem && !first) first = key
  }
  return first
}

/** One field on blur: only when it applies and has been touched. */
export function checkOne(form: HTMLFormElement, held: Held, key: string): void {
  const values = readValues(form, held)
  const rules = rulesFor(form)
  const applies = applicableFields(values, rules).find((k) => k === key)
  showError(form, key, applies ? checkApplicationField(applies, values, rules) : null)
}

/** Puts focus on a field's control (the first radio of a group). */
export function focusField(form: HTMLFormElement, key: string): void {
  const control = controlsOf(form, key)[0]
  control?.focus()
}
