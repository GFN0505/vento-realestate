import { zodResolver } from '@hookform/resolvers/zod'
import {
  type CreateProjectInput,
  createProjectInput,
  type NigerianState,
  PROJECT_PHASES,
  type ProjectDetail,
  type ProjectPhase,
  type ProjectType,
  phaseDatesProblem,
  suggestPhaseDates,
  type UpdateProjectInput,
} from '@vento/shared'
import type { FieldErrors, Resolver, UseFormReturn } from 'react-hook-form'

/*
 * What New / Edit project holds while typing: strings for every field ('' = none), so inputs stay
 * controlled and nothing typed is lost. The shared schema checks the request it becomes.
 */

export type ChosenParcel = { id: string; name: string; reference: string; note: string | null }

export type PhaseDraft = {
  phase: ProjectPhase
  included: boolean
  plannedStartOn: string
  plannedEndOn: string
}

export type ProjectFormValues = {
  name: string
  entityId: string
  type: ProjectType
  state: NigerianState | ''
  lga: string
  area: string
  plannedStartOn: string
  plannedHandoverOn: string
  plannedUnits: string
  areas: { id?: string; name: string }[]
  /** '' = the default (the creator). */
  managerMemberId: string
  /** New project only: the parcels it's built on. */
  parcels: ChosenParcel[]
  /** New project only, step 2: all eight, removed ones unticked. */
  phases: PhaseDraft[]
}

export type ProjectForm = UseFormReturn<ProjectFormValues>

const allPhases = (): PhaseDraft[] =>
  PROJECT_PHASES.map((phase) => ({ phase, included: true, plannedStartOn: '', plannedEndOn: '' }))

/** A parcel to start from: chosen, with its location (New project from a parcel's page). */
type ParcelStart = {
  chosen: ChosenParcel
  state: NigerianState
  lga: string
  area: string | null
}

export function newProjectValues(defaults: {
  entityId: string
  state: NigerianState | ''
  parcel?: ParcelStart
}): ProjectFormValues {
  const parcel = defaults.parcel
  return {
    name: '',
    entityId: defaults.entityId,
    type: 'residential_estate',
    state: parcel?.state ?? defaults.state,
    lga: parcel?.lga ?? '',
    area: parcel?.area ?? '',
    plannedStartOn: '',
    plannedHandoverOn: '',
    plannedUnits: '',
    areas: [],
    managerMemberId: '',
    parcels: parcel ? [parcel.chosen] : [],
    phases: allPhases(),
  }
}

/** Edit: the project as loaded. */
export function projectValues(p: ProjectDetail): ProjectFormValues {
  return {
    name: p.name,
    entityId: p.entity.id,
    type: p.type,
    state: p.location.state,
    lga: p.location.lga,
    area: p.location.area ?? '',
    plannedStartOn: p.plannedStartOn ?? '',
    plannedHandoverOn: p.plannedHandoverOn ?? '',
    plannedUnits: p.plannedUnits === null ? '' : String(p.plannedUnits),
    areas: p.areas.map((a) => ({ id: a.id, name: a.name })),
    managerMemberId: p.manager?.memberId ?? '',
    parcels: [],
    phases: allPhases(),
  }
}

const orNull = (text: string) => (text.trim() === '' ? null : text)

/** "60" → 60; '' → null. Anything else is left for the schema to refuse. */
function unitsFrom(text: string): number | null {
  const t = text.trim().replace(/,/g, '')
  return t === '' ? null : Number(t)
}

/**
 * Step 2's dates: the planned span split by the default weights over the phases kept. Without
 * both project dates, every phase is left undated (allowed while planning).
 */
export function withSuggestedDates(values: ProjectFormValues): PhaseDraft[] {
  const start = values.plannedStartOn
  const end = values.plannedHandoverOn
  if (!start || !end || start > end) {
    return values.phases.map((p) => ({ ...p, plannedStartOn: '', plannedEndOn: '' }))
  }
  const kept = values.phases.filter((p) => p.included).map((p) => p.phase)
  const spans = new Map(suggestPhaseDates(start, end, kept).map((s) => [s.phase, s]))
  return values.phases.map((p) => {
    const s = spans.get(p.phase)
    return s ? { ...p, plannedStartOn: s.plannedStartOn, plannedEndOn: s.plannedEndOn } : p
  })
}

function fieldsFrom(values: ProjectFormValues) {
  return {
    name: values.name,
    entityId: values.entityId,
    type: values.type,
    // '' is refused by the schema with "Choose a state"; the cast only satisfies the type.
    state: values.state as NigerianState,
    lga: values.lga,
    area: values.area,
    plannedStartOn: orNull(values.plannedStartOn),
    plannedHandoverOn: orNull(values.plannedHandoverOn),
    plannedUnits: unitsFrom(values.plannedUnits),
    managerMemberId: orNull(values.managerMemberId),
  }
}

export function createInputFrom(values: ProjectFormValues): CreateProjectInput {
  return {
    ...fieldsFrom(values),
    areas: values.areas.map((a) => a.name.trim()).filter(Boolean),
    parcelIds: values.parcels.map((p) => p.id),
    phases: values.phases
      .filter((p) => p.included)
      .map((p) => ({
        phase: p.phase,
        plannedStartOn: orNull(p.plannedStartOn),
        plannedEndOn: orNull(p.plannedEndOn),
      })),
  }
}

type DirtyFields = Partial<Record<keyof ProjectFormValues, unknown>>

/**
 * Edit project's request: only what changed. State and LGA travel together, and so do the two
 * planned dates (they're checked as a pair).
 */
export function updateInputFrom(
  project: Pick<ProjectDetail, 'id' | 'version'> & Partial<Pick<ProjectDetail, 'areas'>>,
  values: ProjectFormValues,
  dirty: DirtyFields,
): UpdateProjectInput {
  const all = fieldsFrom(values)
  const patch: UpdateProjectInput = { id: project.id, expectedVersion: project.version }
  for (const key of ['name', 'entityId', 'type', 'area', 'plannedUnits'] as const) {
    if (dirty[key]) Object.assign(patch, { [key]: all[key] })
  }
  if (dirty.managerMemberId && all.managerMemberId) patch.managerMemberId = all.managerMemberId
  if (dirty.state || dirty.lga) Object.assign(patch, { state: all.state, lga: all.lga })
  if (dirty.plannedStartOn || dirty.plannedHandoverOn) {
    Object.assign(patch, {
      plannedStartOn: all.plannedStartOn,
      plannedHandoverOn: all.plannedHandoverOn,
    })
  }
  const areas = values.areas
    .filter((a) => a.name.trim())
    .map((a) => ({ ...(a.id && { id: a.id }), name: a.name.trim() }))
  // A removed area leaves no dirty mark in the form (the field is gone), so the list itself is
  // compared with the project's: removing Block A must reach the server, which may refuse it.
  const before = project.areas?.map((a) => ({ id: a.id, name: a.name }))
  if (dirty.areas || (before && JSON.stringify(areas) !== JSON.stringify(before))) {
    patch.areas = areas
  }
  return patch
}

const fieldsResolver = zodResolver(createProjectInput)

/**
 * Checks the fields with the shared New project schema (Edit sends a subset of the same). Each
 * kept phase's dates are checked on its own row, with the same words as the server.
 */
export const projectResolver: Resolver<ProjectFormValues> = async (values, context, options) => {
  const { phases: _, ...input } = createInputFrom(values)
  const result = await fieldsResolver(
    input,
    context,
    // The option names are the same fields; only their declared type differs.
    options as unknown as Parameters<typeof fieldsResolver>[2],
  )
  const errors = result.errors as FieldErrors<ProjectFormValues>
  const units = unitsFrom(values.plannedUnits)
  if (units !== null && !Number.isInteger(units)) {
    errors.plannedUnits = { type: 'units', message: 'Enter a whole number of units' }
  }
  const phaseErrors: Record<number, { type: string; message: string }> = {}
  values.phases.forEach((p, i) => {
    if (!p.included) return
    const problem = phaseDatesProblem(
      { plannedStartOn: orNull(p.plannedStartOn), plannedEndOn: orNull(p.plannedEndOn) },
      {
        plannedStartOn: orNull(values.plannedStartOn),
        plannedHandoverOn: orNull(values.plannedHandoverOn),
      },
    )
    if (problem) phaseErrors[i] = { type: 'phase', message: problem }
  })
  if (!values.phases.some((p) => p.included)) {
    phaseErrors[0] = { type: 'phase', message: 'Keep at least one phase' }
  }
  if (Object.keys(phaseErrors).length > 0) {
    ;(errors as Record<string, unknown>).phases = phaseErrors
  }
  return Object.keys(errors).length > 0 ? { values: {}, errors } : { values, errors: {} }
}

/** Step 1's fields: Next checks these before showing the phases. */
export const DETAILS_FIELDS = [
  'name',
  'entityId',
  'type',
  'state',
  'lga',
  'area',
  'plannedStartOn',
  'plannedHandoverOn',
  'plannedUnits',
  'areas',
  'managerMemberId',
] as const
