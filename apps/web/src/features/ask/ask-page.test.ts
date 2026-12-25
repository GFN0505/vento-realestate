import { describe, expect, it } from 'vitest'
import { askPageOf } from './ask-page'

const PROJECT = '01900000-0000-7000-8000-000000000001'
const ENTITY = '01900000-0000-7000-8000-000000000002'
const SALE = '01900000-0000-7000-8000-000000000003'
const UNIT = '01900000-0000-7000-8000-000000000004'

const leaf = (routeId: string, params: Record<string, string | undefined> = {}) => ({
  routeId,
  params,
})

describe('the page pointer sent with a question', () => {
  it('names the page and the shell’s company and project', () => {
    expect(
      askPageOf(leaf('/_app/_shell/sales/overdue'), { entity: ENTITY, project: PROJECT }),
    ).toEqual({ key: 'overdue', entityId: ENTITY, projectId: PROJECT })
  })

  it('points at the record on a sale, a project or a parcel', () => {
    expect(
      askPageOf(
        leaf('/_app/_shell/sales/subscriptions/{-$subscriptionId}', { subscriptionId: SALE }),
        {},
      ),
    ).toEqual({ key: 'subscription', recordId: SALE })
    expect(askPageOf(leaf('/_app/_shell/sales/subscriptions/{-$subscriptionId}'), {})).toEqual({
      key: 'subscriptions',
    })
    expect(askPageOf(leaf('/_app/_shell/projects/$projectId', { projectId: PROJECT }), {})).toEqual(
      { key: 'project', recordId: PROJECT },
    )
  })

  it('points at the unit on a unit’s page, and at no record on the units list', () => {
    expect(askPageOf(leaf('/_app/_shell/sales/units_/$unitId', { unitId: UNIT }), {})).toEqual({
      key: 'unit',
      recordId: UNIT,
    })
    expect(askPageOf(leaf('/_app/_shell/sales/units'), {})).toEqual({ key: 'units' })
  })

  it('leaves out anything that isn’t an id, and calls unknown pages other', () => {
    expect(
      askPageOf(leaf('/_app/_shell/projects/$projectId', { projectId: 'nope' }), { entity: 'x' }),
    ).toEqual({ key: 'project' })
    expect(askPageOf(leaf('/_app/_shell/hr'), {})).toEqual({ key: 'other' })
    expect(askPageOf(undefined, {})).toEqual({ key: 'other' })
  })
})
