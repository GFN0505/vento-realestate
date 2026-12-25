import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ASK_LINK_KEYS, ASK_LINKS, askHref } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { wantsActivity } from '@/features/sales/use-activity-landing'
import { validateSubscriptionsSearch } from '@/features/subscriptions/subscriptions-search'

// Every page an Ask answer may link to (decision 0069) must be a real route: the server builds
// the URL from ASK_LINKS, and a renamed route would otherwise send people to the 404 page.

const tree = readFileSync(join(import.meta.dirname, '../../routeTree.gen.ts'), 'utf8')
const union = tree.slice(tree.indexOf('fullPaths:'), tree.indexOf('fileRoutesByTo'))
const tidy = (path: string) => path.replace(/(.)\/$/, '$1') || '/'
/**
 * The router's full paths, index slashes dropped. An optional segment (`/{-$subscriptionId}`)
 * counts both ways: without it (the list) and with it as a param (one record, Ask brick 2).
 */
const ROUTES = new Set(
  [...union.matchAll(/\| '([^']+)'/g)].flatMap((m) => {
    const path = m[1] ?? ''
    return [
      tidy(path.replace(/\/\{-\$[A-Za-z]+\}/g, '')),
      tidy(path.replace(/\{-(\$[A-Za-z]+)\}/g, '$1')),
    ]
  }),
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

  it('opens a sale or a unit at its Activity, in words those pages read', () => {
    const sale = askHref('subscription', { subscriptionId: 's1' }, { activity: '1', tab: 'x' })
    const unit = askHref('unit', { unitId: 'u1' }, { activity: '1' })
    expect(sale).toBe('/sales/subscriptions/s1?activity=1')
    expect(unit).toBe('/sales/units/u1?activity=1')
    const searchOf = (href: string | null) =>
      Object.fromEntries(new URL(href ?? '', 'http://x').searchParams)
    expect(validateSubscriptionsSearch(searchOf(sale)).activity).toBe(1)
    expect(wantsActivity(searchOf(unit))).toBe(true)
  })
})
