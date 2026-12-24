import { describe, expect, it } from 'vitest'
import { routeFor } from './routing'

const origin = 'https://app.vento.ng'
const get = (path: string, mode = 'cors') => ({ method: 'GET', url: `${origin}${path}`, mode })

describe('service worker routing', () => {
  it.each([
    '/rpc/projects/diary/create',
    '/api/auth/session',
    '/health',
    '/p/abcDEF0123456789abcdef',
    '/p/abcDEF0123456789abcdef/pdf',
    '/apply/abcDEF0123456789abcdef',
    '/apply/abcDEF0123456789abcdef/prefill',
  ])('never serves or caches %s', (path) => {
    expect(routeFor(get(path, 'navigate'), origin)).toBe('bypass')
    expect(routeFor(get(path), origin)).toBe('bypass')
  })

  it('sends app navigations to the network, with the cached app as the fallback', () => {
    expect(routeFor(get('/diary/new', 'navigate'), origin)).toBe('navigation')
    expect(routeFor(get('/', 'navigate'), origin)).toBe('navigation')
  })

  it('treats /console as an ordinary app address, now that the console has its own host', () => {
    expect(routeFor(get('/console', 'navigate'), origin)).toBe('navigation')
  })

  it('serves hashed build files cache first', () => {
    expect(routeFor(get('/assets/index-DevqJ5n7.js'), origin)).toBe('asset')
  })

  it('leaves writes, other sites and look-alike paths alone', () => {
    expect(routeFor({ ...get('/assets/x.js'), method: 'POST' }, origin)).toBe('bypass')
    expect(
      routeFor({ method: 'GET', url: 'https://cdn.example.com/assets/x.js', mode: 'cors' }, origin),
    ).toBe('bypass')
    expect(routeFor(get('/apiary', 'navigate'), origin)).toBe('navigation')
    expect(routeFor(get('/favicon.svg'), origin)).toBe('bypass')
  })
})
