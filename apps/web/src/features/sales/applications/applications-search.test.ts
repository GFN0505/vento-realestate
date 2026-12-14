import { describe, expect, it } from 'vitest'
import { applicationsListInput } from './applications-queries'
import { validateApplicationsSearch } from './applications-search'

const UNIT = '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a6b'
const TYPE = '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a6c'
const PLAN = '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a6d'

describe('the applications address', () => {
  it('keeps the chip, search, sort and page', () => {
    expect(
      validateApplicationsSearch({
        chip: 'to_review',
        q: ' ada ',
        sort: 'applicant',
        dir: 'asc',
        page: '3',
      }),
    ).toEqual({ chip: 'to_review', q: 'ada', sort: 'applicant', dir: 'asc', page: 3 })
  })

  it('ignores what it cannot use', () => {
    expect(
      validateApplicationsSearch({ chip: 'opened', sort: 'price', page: '1', sheet: 'review' }),
    ).toEqual({})
  })

  it("keeps the review's Decline and Reserve, without the Send sheet's unit or plan", () => {
    expect(validateApplicationsSearch({ sheet: 'decline', unit: UNIT, plan: PLAN })).toEqual({
      sheet: 'decline',
    })
    expect(validateApplicationsSearch({ sheet: 'reserve' })).toEqual({ sheet: 'reserve' })
  })

  it('reads the unit, type and plan only with the Send sheet, and a unit wins over a type', () => {
    expect(validateApplicationsSearch({ unit: UNIT, plan: PLAN })).toEqual({})
    expect(
      validateApplicationsSearch({ sheet: 'send', unit: UNIT, type: TYPE, plan: PLAN }),
    ).toEqual({ sheet: 'send', unit: UNIT, plan: PLAN })
    expect(validateApplicationsSearch({ sheet: 'send', type: TYPE, unit: 'A-14' })).toEqual({
      sheet: 'send',
      type: TYPE,
    })
  })
})

describe("the list's request", () => {
  it('is newest sent first by default, with the shell company and project', () => {
    expect(applicationsListInput({ entity: UNIT, project: 'nope' })).toMatchObject({
      page: 1,
      pageSize: 50,
      entityId: UNIT,
      projectId: undefined,
      sort: 'sent',
      dir: 'desc',
    })
  })

  it('treats To review as a queue: the longest waiting first', () => {
    expect(applicationsListInput({ chip: 'to_review' })).toMatchObject({
      chip: 'to_review',
      sort: 'submitted',
      dir: 'asc',
    })
    expect(applicationsListInput({ chip: 'to_review', sort: 'applicant' })).toMatchObject({
      sort: 'applicant',
      dir: 'asc',
    })
  })
})
