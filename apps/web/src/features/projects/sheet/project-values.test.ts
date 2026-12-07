import { describe, expect, it } from 'vitest'
import { projectFixture } from '../detail/project.fixture'
import {
  createInputFrom,
  newProjectValues,
  projectResolver,
  updateInputFrom,
  withSuggestedDates,
} from './project-values'

const ENTITY = '0193a000-0000-7000-8000-000000000002'
const resolve = (values: ReturnType<typeof newProjectValues>) =>
  projectResolver(values, undefined, { fields: {}, shouldUseNativeValidation: false })

describe('New / Edit project values', () => {
  it('suggests phase dates over the planned span, only for the phases kept', () => {
    const values = {
      ...newProjectValues({ entityId: ENTITY, state: 'Lagos' }),
      plannedStartOn: '2026-01-05',
      plannedHandoverOn: '2027-06-30',
    }
    values.phases = values.phases.map((p) =>
      p.phase === 'external_works' ? { ...p, included: false } : p,
    )
    const phases = withSuggestedDates(values)
    expect(phases[0]?.plannedStartOn).toBe('2026-01-05')
    expect(phases.filter((p) => p.included).at(-1)?.plannedEndOn).toBe('2027-06-30')
    expect(phases.find((p) => p.phase === 'external_works')?.plannedStartOn).toBe('')
  })

  it('sends the kept phases, parcels and areas on create', () => {
    const values = {
      ...newProjectValues({
        entityId: ENTITY,
        state: 'Lagos',
        parcel: {
          chosen: { id: ENTITY, name: 'P', reference: 'P-0009', note: null },
          state: 'Lagos',
          lga: 'Eti-Osa',
          area: null,
        },
      }),
      name: 'Victoria Gardens Phase 2',
      lga: 'Eti-Osa',
      plannedUnits: '60',
      areas: [{ name: 'Block A' }, { name: ' ' }],
    }
    values.phases = values.phases.map((p) => ({ ...p, included: p.phase !== 'handover' }))
    const input = createInputFrom(values)
    expect(input).toMatchObject({
      plannedUnits: 60,
      areas: ['Block A'],
      parcelIds: [ENTITY],
      plannedStartOn: null,
    })
    expect(input.phases).toHaveLength(7)
  })

  it('fills the location from a parcel to start from', () => {
    const values = newProjectValues({
      entityId: ENTITY,
      state: '',
      parcel: {
        chosen: { id: ENTITY, name: 'Victoria Gardens tract', reference: 'P-0009', note: null },
        state: 'Lagos',
        lga: 'Eti-Osa',
        area: 'Ajah',
      },
    })
    expect(values).toMatchObject({ state: 'Lagos', lga: 'Eti-Osa', area: 'Ajah' })
    expect(values.parcels.map((p) => p.reference)).toEqual(['P-0009'])
  })

  it('sends only what changed on edit, both dates together', () => {
    const project = projectFixture()
    const values = {
      ...newProjectValues({ entityId: ENTITY, state: 'Lagos' }),
      // An edit form starts from the project's own areas.
      areas: project.areas.map((a) => ({ id: a.id, name: a.name })),
      plannedStartOn: '2026-02-10',
      plannedHandoverOn: '2027-07-28',
    }
    expect(updateInputFrom(project, values, { plannedStartOn: true })).toEqual({
      id: project.id,
      expectedVersion: 3,
      plannedStartOn: '2026-02-10',
      plannedHandoverOn: '2027-07-28',
    })
  })

  it('refuses a phase outside the project dates, on its own row', async () => {
    const values = {
      ...newProjectValues({ entityId: ENTITY, state: 'Lagos' }),
      name: 'Abuja Heights',
      lga: 'Eti-Osa',
      plannedStartOn: '2026-01-05',
      plannedHandoverOn: '2026-06-30',
    }
    values.phases = values.phases.map((p, i) =>
      i === 0 ? { ...p, plannedStartOn: '2025-12-01', plannedEndOn: '2026-01-10' } : p,
    )
    const { errors } = await resolve(values)
    expect((errors.phases as unknown as Record<number, { message: string }>)[0]?.message).toBe(
      'Keep phase dates between the planned start and handover',
    )
  })

  it('asks for a whole number of units', async () => {
    const values = {
      ...newProjectValues({ entityId: ENTITY, state: 'Lagos' }),
      name: 'Abuja Heights',
      lga: 'Eti-Osa',
      plannedUnits: '6.5',
    }
    const { errors } = await resolve(values)
    expect(errors.plannedUnits?.message).toBe('Enter a whole number of units')
  })

  it('sends a removed area even though the form marks nothing dirty (Sales slice 1 review T2)', () => {
    const project = projectFixture()
    const kept = project.areas.slice(1).map((a) => ({ id: a.id, name: a.name }))
    const values = { ...newProjectValues({ entityId: ENTITY, state: 'Lagos' }), areas: kept }
    expect(updateInputFrom(project, values, {}).areas).toEqual(kept)
  })
})
