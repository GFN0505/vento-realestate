import { describe, expect, it } from 'vitest'
import {
  issueBadgeText,
  issuesEmptyText,
  issueTone,
  openForText,
  resolvedText,
} from './issue-words'
import { openCountsText } from './issues-list'

describe("issues' words", () => {
  it('colours open issues by kind and resolved ones emerald, always with words', () => {
    expect(issueTone('safety')).toBe('rose')
    expect(issueTone('quality')).toBe('amber')
    expect(issueTone('other')).toBe('slate')
    expect(issueTone('safety', 'resolved')).toBe('emerald')
    expect(issueBadgeText('safety')).toBe('Safety')
    expect(issueBadgeText('quality', 'resolved')).toBe('Quality · resolved')
  })

  it('says how long an issue has been open', () => {
    expect(openForText(0)).toBe('Open today')
    expect(openForText(1)).toBe('Open 1 day')
    expect(openForText(3)).toBe('Open 3 days')
  })

  it('names who resolved it and when', () => {
    expect(
      resolvedText({ resolvedBy: { name: 'Kunle Ojo' }, resolvedAt: '2026-12-01T10:00:00Z' }),
    ).toBe('Resolved by Kunle Ojo, 1 Dec 2026')
    expect(resolvedText({ resolvedBy: null, resolvedAt: null })).toBeNull()
  })

  it('counts open issues by kind', () => {
    expect(openCountsText({ open: 3, safety: 1, quality: 2, other: 0 })).toBe(
      '3 open · 1 safety, 2 quality',
    )
    expect(openCountsText({ open: 0, safety: 0, quality: 0, other: 0 })).toBe('None open')
  })

  it("says why the list is empty in the project's words", () => {
    expect(issuesEmptyText('open', false, true)).toBe('No open issues on this project.')
    expect(issuesEmptyText('resolved', false, true)).toBe('No resolved issues yet.')
    expect(issuesEmptyText('open', true, true)).toBe('No issues of this kind here.')
  })
})
