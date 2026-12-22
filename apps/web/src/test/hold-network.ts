import { afterEach, beforeEach, vi } from 'vitest'

/**
 * For component tests whose mocks cover `client` but not every read the page makes through
 * `orpc` (a refetch after a save, a query the test doesn't care about). Unmocked, those reach
 * jsdom's fetch, fail, start the connection probe and flip the app offline part-way through the
 * test, earlier on a slow CI runner than on a laptop. Here they wait instead, and the probe never
 * decides anything. Call once at the top of the file.
 */
export function holdNetwork() {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })
}
