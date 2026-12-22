import {
  createPlanTemplateInput,
  type PlanTemplateRow,
  planPercentText,
  updatePlanTemplateInput,
} from '@vento/shared'
import { type Issues, problemsOf } from '@/features/sales/form-parts'

/** The plan sheet's values, as typed. */
export type PlanValues = {
  name: string
  depositMinPercent: string
  maxMonths: string
  priceChangePercent: string
  projects: 'all' | string[]
  isDefault: boolean
}

export const PLAN_FIELDS = [
  'name',
  'depositMinPercent',
  'maxMonths',
  'priceChangePercent',
  'projectIds',
] as const

/** "30.00" → "30", "-5.00" → "-5" (the field takes a plain minus). */
const typed = (percent: string) => planPercentText(percent).replace('%', '').replace('−', '-')

export const NEW_PLAN: PlanValues = {
  name: '',
  depositMinPercent: '30',
  maxMonths: '12',
  priceChangePercent: '0',
  projects: 'all',
  isDefault: false,
}

export function valuesFromPlan(plan: PlanTemplateRow): PlanValues {
  return {
    name: plan.name,
    depositMinPercent: typed(plan.depositMinPercent),
    maxMonths: String(plan.maxMonths),
    priceChangePercent: typed(plan.priceChangePercent),
    projects: plan.allProjects ? 'all' : plan.projects.map((p) => p.id),
    isDefault: plan.isDefault,
  }
}

const WHOLE = /^\s*\d{1,3}\s*$/

function body(values: PlanValues) {
  return {
    name: values.name,
    depositMinPercent: values.depositMinPercent,
    maxMonths: WHOLE.test(values.maxMonths) ? Number(values.maxMonths) : Number.NaN,
    priceChangePercent: values.priceChangePercent.trim() === '' ? '0' : values.priceChangePercent,
    projectIds: values.projects,
    isDefault: values.isDefault,
  }
}

type Parsed<T> = { ok: true; input: T } | { ok: false; problems: Record<string, string> }

function problems(error: Issues, values: PlanValues): Record<string, string> {
  const found = problemsOf(error)
  // A number field that isn't one: say what's needed, not the schema's type words.
  if (!WHOLE.test(values.maxMonths)) found.maxMonths = 'Enter whole months, from 0 to 120'
  return found
}

/** A new plan, checked with the create's own schema. */
export function parseNewPlan(values: PlanValues): Parsed<ReturnType<typeof body>> {
  const result = createPlanTemplateInput.safeParse(body(values))
  return result.success
    ? { ok: true, input: body(values) }
    : { ok: false, problems: problems(result.error as Issues, values) }
}

/** An edit: the whole plan again, with the version it was loaded at. */
export function parsePlanUpdate(
  values: PlanValues,
  plan: Pick<PlanTemplateRow, 'id' | 'version'>,
): Parsed<ReturnType<typeof body> & { id: string; expectedVersion: number }> {
  const input = { ...body(values), id: plan.id, expectedVersion: plan.version }
  const result = updatePlanTemplateInput.safeParse(input)
  return result.success
    ? { ok: true, input }
    : { ok: false, problems: problems(result.error as Issues, values) }
}

export function samePlan(a: PlanValues, b: PlanValues): boolean {
  const ids = (p: PlanValues['projects']) => (p === 'all' ? 'all' : [...p].sort().join(','))
  return (
    a.name.trim() === b.name.trim() &&
    a.depositMinPercent.trim() === b.depositMinPercent.trim() &&
    a.maxMonths.trim() === b.maxMonths.trim() &&
    a.priceChangePercent.trim() === b.priceChangePercent.trim() &&
    ids(a.projects) === ids(b.projects) &&
    a.isDefault === b.isDefault
  )
}
