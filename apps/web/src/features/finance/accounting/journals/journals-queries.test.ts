import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { prefetchJournals } from './journals-queries'

const ID = '0190b000-0000-7000-8000-000000000001'

/** The procedure paths the prefetch asked for. */
function asked(preload: boolean) {
  const client = new QueryClient()
  const spy = vi.spyOn(client, 'prefetchQuery').mockResolvedValue(undefined)
  prefetchJournals(client, ID, { page: 2 }, preload)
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
})
