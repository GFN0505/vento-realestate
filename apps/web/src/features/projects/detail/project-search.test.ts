import { describe, expect, it } from 'vitest'
import { validateProjectSearch } from './project-search'

const ID = '0193a000-0000-7000-8000-000000000001'

describe("a project's address", () => {
  it('keeps the sheet, and a milestone only with the milestone sheet', () => {
    expect(validateProjectSearch({ sheet: 'milestone', milestone: ID })).toMatchObject({
      sheet: 'milestone',
      milestone: ID,
    })
    expect(validateProjectSearch({ sheet: 'progress', milestone: ID }).milestone).toBeUndefined()
  })

  it('drops unknown tabs, sheets and ids', () => {
    expect(
      validateProjectSearch({ tab: 'budget', sheet: 'po', milestone: 'x', page: 'a' }),
    ).toEqual({
      tab: undefined,
      sheet: undefined,
      milestone: undefined,
      page: undefined,
    })
    expect(validateProjectSearch({ tab: 'activity' }).tab).toBe('activity')
  })

  it('keeps the diary and issues sheets and filters only on their tab', () => {
    expect(
      validateProjectSearch({ tab: 'diary', entry: ID, filter: 'delays', listPage: '2' }),
    ).toMatchObject({ tab: 'diary', entry: ID, filter: 'delays', listPage: 2 })
    expect(
      validateProjectSearch({ tab: 'issues', issue: ID, status: 'resolved', type: 'safety' }),
    ).toMatchObject({ tab: 'issues', issue: ID, status: 'resolved', type: 'safety' })
    expect(validateProjectSearch({ entry: ID, issue: ID, filter: 'delays' })).toMatchObject({
      entry: undefined,
      issue: undefined,
      filter: undefined,
    })
  })
})
