import {
  APPLICATION_FIELD_MESSAGES,
  type SendApplicationInput,
  sendApplicationInput,
  toE164,
} from '@vento/shared'
import { isRecord, readJson, writeJson } from '@vento/ui/lib/storage'
import { type Issues, problemsOf } from '@/features/sales/form-parts'

/*
 * The Send application form sheet's values (Sales slice 4 plan §8): the project, the prospect's
 * name and phone as typed (both optional, never trusted for matching), and what they're
 * considering. The shared schema trims, checks and says what's wrong.
 */

export type SendValues = {
  projectId: string
  name: string
  phoneCountry: string
  phoneNational: string
  /** '' (not sure yet), `unit:<id>` or `type:<id>`. */
  interest: string
  planId: string
}

export type SendField = 'projectId' | 'name' | 'phone' | 'interest' | 'planId'

/** Where the first problem's focus goes, top to bottom. */
export const SEND_FIELD_ORDER: readonly SendField[] = [
  'projectId',
  'name',
  'phone',
  'interest',
  'planId',
]

export type SendStart = { projectId?: string; unit?: string; type?: string; plan?: string }

/** What this device remembers between sends: the last project and phone country code. */
type Remembered = { projectId: string; phoneCountry: string }

const memoryKey = (organizationId: string) => `vento:applications:send:${organizationId}`

const isRemembered = (value: unknown): value is Remembered =>
  isRecord(value) && typeof value.projectId === 'string' && typeof value.phoneCountry === 'string'

export function rememberedSend(organizationId: string): Remembered | null {
  return readJson(memoryKey(organizationId), isRemembered)
}

export function rememberSend(organizationId: string, values: SendValues): void {
  writeJson(memoryKey(organizationId), {
    projectId: values.projectId,
    phoneCountry: values.phoneCountry,
  } satisfies Remembered)
}

/**
 * The project the sheet starts on: the one the page named, else the last one sent from this
 * device, else the only one. With several and no memory, the person chooses: a form sent for the
 * wrong project carries the wrong company's name and declaration.
 */
export function startProject(
  options: readonly { id: string }[],
  named: string | undefined,
  remembered: string | undefined,
): string {
  const listed = (id: string | undefined) => (id && options.some((p) => p.id === id) ? id : null)
  return listed(named) ?? listed(remembered) ?? (options.length === 1 ? (options[0]?.id ?? '') : '')
}

export function blankSend(start: SendStart, projectId: string, phoneCountry = 'NG'): SendValues {
  // What the page named belongs to its project only.
  const own = start.projectId === undefined || start.projectId === projectId
  const interest =
    own && start.unit ? `unit:${start.unit}` : own && start.type ? `type:${start.type}` : ''
  return {
    projectId,
    name: '',
    phoneCountry,
    phoneNational: '',
    interest,
    planId: own ? (start.plan ?? '') : '',
  }
}

/** Something typed that closing the sheet would lose. */
export const sendDirty = (v: SendValues) => v.name.trim() !== '' || v.phoneNational.trim() !== ''

function interestOf(interest: string): SendApplicationInput['interest'] {
  const [kind, id] = interest.split(':')
  if (!id) return undefined
  return kind === 'unit' ? { unitId: id } : kind === 'type' ? { unitTypeId: id } : undefined
}

/** The send's input: blanks left out, the phone in E.164 when it makes one (else as typed). */
export function sendInput(v: SendValues): SendApplicationInput {
  const national = v.phoneNational.trim()
  const phone = national === '' ? '' : (toE164(v.phoneCountry, national) ?? national)
  const name = v.name.trim()
  return {
    projectId: v.projectId,
    ...(name || phone ? { prospect: { name, phone } } : {}),
    ...(v.interest ? { interest: interestOf(v.interest) } : {}),
    ...(v.planId ? { planTemplateId: v.planId } : {}),
  }
}

export type ParsedSend =
  | { ok: true; input: SendApplicationInput }
  | { ok: false; problems: Partial<Record<SendField, string>> }

const FIELD_OF: Record<string, SendField> = {
  projectId: 'projectId',
  'prospect.name': 'name',
  'prospect.phone': 'phone',
  interest: 'interest',
  'interest.unitId': 'interest',
  'interest.unitTypeId': 'interest',
  planTemplateId: 'planId',
}

/** Checks the whole sheet with the send's own schema. */
export function parseSend(v: SendValues): ParsedSend {
  const problems: Partial<Record<SendField, string>> = {}
  if (!v.projectId) problems.projectId = 'Choose a project'
  // The public form's own phone check: a number that makes no full number with its country code.
  const national = v.phoneNational.trim()
  if (national !== '' && toE164(v.phoneCountry, national) === null) {
    problems.phone = APPLICATION_FIELD_MESSAGES.phoneInvalid
  }
  const input = sendInput({ ...v, projectId: v.projectId || PLACEHOLDER_ID })
  const result = sendApplicationInput.safeParse(input)
  if (!result.success) {
    for (const [path, message] of Object.entries(problemsOf(result.error as Issues))) {
      const field = FIELD_OF[path]
      if (field && !problems[field]) problems[field] = message
    }
  }
  return Object.keys(problems).length > 0 ? { ok: false, problems } : { ok: true, input }
}

/** Lets the typed fields be checked before a project is chosen; never sent. */
const PLACEHOLDER_ID = '00000000-0000-7000-8000-000000000000'

/** One field's problem, for checking on blur: only the two that are typed. */
export function sendFieldProblem(field: 'name' | 'phone', v: SendValues): string | null {
  const parsed = parseSend({ ...v, projectId: v.projectId || PLACEHOLDER_ID })
  return parsed.ok ? null : (parsed.problems[field] ?? null)
}

/**
 * The values as they'll be sent: once the choices have loaded, an interest or plan they don't
 * list (a unit sold since the link to this sheet was made) is dropped rather than refused.
 */
export function known(
  v: SendValues,
  interest: { types: readonly { value: string }[]; units: readonly { value: string }[] } | null,
  plans: readonly { id: string }[] | null,
): SendValues {
  const interestListed =
    !interest ||
    v.interest === '' ||
    [...interest.types, ...interest.units].some((o) => o.value === v.interest)
  const planListed = !plans || v.planId === '' || plans.some((p) => p.id === v.planId)
  return {
    ...v,
    interest: interestListed ? v.interest : '',
    planId: planListed ? v.planId : '',
  }
}
