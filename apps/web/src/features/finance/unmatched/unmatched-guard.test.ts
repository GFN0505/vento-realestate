import { QueryClient } from '@tanstack/react-query'
import { isNotFound } from '@tanstack/react-router'
import type { Me } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it } from 'vitest'
import { meQuery } from '@/features/account/api'
import { Route } from '@/routes/_app/_shell/finance/unmatched'

const flags = { features: [{ key: 'finance.paystack' as const, earlyAccess: false }] }

/** The route's own guard, with `me` as the `_app` guard leaves it in the cache. */
function open(me: Me): unknown {
  const queryClient = new QueryClient()
  queryClient.setQueryData(meQuery().queryKey, me)
  const guard = Route.options.beforeLoad as (o: { context: unknown }) => void
  try {
    guard({ context: { queryClient } })
    return 'open'
  } catch (error) {
    return isNotFound(error) ? 'not found' : error
  }
}

describe("Unmatched money in's address guard", () => {
  it('opens for Finance with Paystack on', () => {
    expect(open(testMe('finance', flags))).toBe('open')
  })

  it('does not exist without Paystack', () => {
    expect(open(testMe('finance'))).toBe('not found')
  })

  it('does not exist for a member limited to projects', () => {
    const me = testMe('finance', flags)
    if (!me.member) throw new Error('no member')
    const limited = { ...me, member: { ...me.member, projectIds: ['p'], projects: [] } }
    expect(open(limited)).toBe('not found')
  })
})
