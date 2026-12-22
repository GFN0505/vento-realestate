import { describe, expect, it } from 'vitest'
import { projectAccessText } from './access-words'

describe('projectAccessText', () => {
  it('reads one project as "Only" that project', () => {
    expect(projectAccessText(['Victoria Gardens Phase 2'])).toBe('Only Victoria Gardens Phase 2')
  })

  it('joins two projects with "and"', () => {
    expect(projectAccessText(['Parkview', 'Victoria Gardens Phase 2'])).toBe(
      'Only Parkview and Victoria Gardens Phase 2',
    )
  })

  it('lists three or more with commas and a final "and"', () => {
    expect(projectAccessText(['A', 'B', 'C'])).toBe('Only A, B and C')
  })
})
