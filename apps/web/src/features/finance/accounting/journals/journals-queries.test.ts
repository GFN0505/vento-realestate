import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { prefetchJournals } from './journals-queries'

const ID = '0190b000-0000-7000-8000-000000000001'

/** The procedure paths the prefetch asked for. */
function asked(preload: boolean, entryId: string | null = ID, search: object = { page: 2 }) {
  const client = new QueryClient()
  const spy = vi.spyOn(client, 'prefetchQuery').mockResolvedValue(undefined)
  prefetchJournals(client, entryId ?? undefined, search as Record<string, unknown>, preload)
  return spy.mock.calls.map(([options]) => JSON.stringify(options.queryKey))
}

describe('prefetchJournals', () => {
  it('reads the entry and its lines’ page when the entry opens', () => {
    const keys = asked(false)
    expect(keys).toHaveLength(2)
    expect(keys[1]).toContain('lines')
  })

  it('reads only the entry on a hover, sparing the read limit', () => {
    const keys = asked(true)
    expect(keys).toHaveLength(1)
    expect(keys[0]).not.toContain('lines')
  })

  it('reads the drafts’ counts beside the list, and the chip’s rows and the open draft too', () => {
    const keys = asked(false, null, { entity: ID, drafts: 'sent', journal: ID, page: 2 })
    expect(keys).toHaveLength(4)
    expect(keys[0]).toContain('drafts')
    expect(keys[0]).toContain('get')
    expect(keys[1]).not.toContain('drafts')
    expect(keys[1]).toContain('"page":1')
    expect(keys.slice(2).every((k) => k.includes('drafts'))).toBe(true)
    expect(keys[3]).toContain('"status":"sent"')
  })
})
