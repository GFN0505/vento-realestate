import { describe, expect, it } from 'vitest'
import { shouldRelink } from './use-relink'

const now = Date.parse('2026-12-01T10:00:00Z')

describe('re-reading links after a thumbnail fails', () => {
  it('re-reads once the links have run out', () => {
    expect(shouldRelink('2026-12-01T09:59:00Z', null, now)).toBe(true)
  })

  it('leaves a photo that fails while its links are still good, so it never loops', () => {
    expect(shouldRelink('2026-12-01T10:05:00Z', null, now)).toBe(false)
  })

  it('re-reads at most once for the same links', () => {
    expect(shouldRelink('2026-12-01T09:59:00Z', '2026-12-01T09:59:00Z', now)).toBe(false)
  })

  it('does nothing for a read without links', () => {
    expect(shouldRelink(null, null, now)).toBe(false)
  })
})
