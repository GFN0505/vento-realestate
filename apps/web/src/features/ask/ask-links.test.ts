import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ASK_LINK_KEYS, ASK_LINKS, askHref } from '@vento/shared'
import { describe, expect, it } from 'vitest'

// Every page an Ask answer may link to (decision 0069) must be a real route: the server builds
// the URL from ASK_LINKS, and a renamed route would otherwise send people to the 404 page.

const tree = readFileSync(join(import.meta.dirname, '../../routeTree.gen.ts'), 'utf8')
const union = tree.slice(tree.indexOf('fullPaths:'), tree.indexOf('fileRoutesByTo'))
/** The router's full paths: optional segments (`/{-$receiptId}`) and index slashes dropped. */
const ROUTES = new Set(
  [...union.matchAll(/\| '([^']+)'/g)].map(
    (m) => (m[1] ?? '').replace(/\/\{-\$[A-Za-z]+\}/g, '').replace(/(.)\/$/, '$1') || '/',
  ),
)

describe('ASK_LINKS', () => {
  it('reads the route tree', () => {
    expect(ROUTES.size).toBeGreaterThan(40)
    expect(ROUTES.has('/finance/buyers-who-owe')).toBe(true)
  })

  it.each(ASK_LINK_KEYS.map((key) => [key, ASK_LINKS[key].path] as const))(
    '%s opens a real page (%s)',
    (_key, path) => {
      expect(ROUTES.has(path)).toBe(true)
    },
  )

  it('fills path params and keeps only the allowed search names', () => {
    expect(askHref('project', { projectId: 'p1' }, { tab: 'budget', entity: 'e' })).toBe(
      '/projects/p1?tab=budget',
    )
    expect(askHref('project')).toBeNull()
  })
})
