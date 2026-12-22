import { describe, expect, it } from 'vitest'
import { cacheNames, isCacheableAsset, MATCH, staleCaches } from './cache-rules'

const response = (status: number, type: string | null) => ({
  status,
  headers: { get: (name: string) => (name === 'content-type' ? type : null) },
})

describe('service worker cache rules', () => {
  it('keeps only 2xx build files, never an error or an HTML page under /assets/', () => {
    expect(isCacheableAsset(response(200, 'text/javascript'))).toBe(true)
    expect(isCacheableAsset(response(200, 'text/css; charset=utf-8'))).toBe(true)
    expect(isCacheableAsset(response(404, 'text/javascript'))).toBe(false)
    expect(isCacheableAsset(response(503, null))).toBe(false)
    expect(isCacheableAsset(response(200, 'text/html; charset=utf-8'))).toBe(false)
  })

  it('versions both caches by build', () => {
    expect(cacheNames('abc123')).toEqual({
      precache: 'vento-precache-abc123',
      runtime: 'vento-runtime-abc123',
    })
  })

  it("deletes an older build's caches and the unversioned runtime cache on activate", () => {
    const names = [
      'vento-precache-old',
      'vento-precache-new',
      'vento-runtime',
      'vento-runtime-old',
      'vento-runtime-new',
      'someone-elses-cache',
    ]
    expect(staleCaches(names, 'new')).toEqual([
      'vento-precache-old',
      'vento-runtime',
      'vento-runtime-old',
    ])
  })

  it('matches cached files whatever the Vary header says', () => {
    expect(MATCH.ignoreVary).toBe(true)
  })
})
