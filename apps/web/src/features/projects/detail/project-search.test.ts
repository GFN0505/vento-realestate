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
})
