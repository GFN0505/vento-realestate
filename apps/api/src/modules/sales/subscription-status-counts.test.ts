import { listSubscriptionsInput } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '@/access/context'
import { withRollback } from '@/test/db'
import { overdueWorld } from './overdue/overdue.test-world'
import { TODAY } from './sales.test-world'
import { subscriptionStatusCounts } from './subscription-status-counts'
import { listSubscriptions } from './subscriptions-read'

// Ask's subscriptions seam (plan ask-brick-1 §7): each status count is the Subscriptions chip's
// total, inside the member's companies and projects.

async function parity(ctx: ServiceContext, f: { entityId?: string; projectId?: string } = {}) {
  const total = async (chip?: 'offered' | 'active' | 'completed' | 'ended') =>
    (await listSubscriptions(ctx, listSubscriptionsInput.parse({ ...f, chip, pageSize: 1 }), TODAY))
      .total
  const counts = await subscriptionStatusCounts(ctx, f)
  const of = (...statuses: string[]) =>
    counts.filter((c) => statuses.includes(c.status)).reduce((n, c) => n + c.count, 0)
  expect(of('offered')).toBe(await total('offered'))
  expect(of('active')).toBe(await total('active'))
  expect(of('completed')).toBe(await total('completed'))
  expect(of('lapsed', 'cancelled', 'defaulted')).toBe(await total('ended'))
  expect(counts.reduce((n, c) => n + c.count, 0)).toBe(await total())
  return counts
}

describe('subscriptionStatusCounts', { timeout: 30_000 }, () => {
  it('matches the Subscriptions chips for everyone, a company, a project and limited members', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const grace = await w.ctxOf(w.grace.user)
      const all = await parity(grace)
      expect(all.find((c) => c.status === 'active')?.count).toBe(3)
      expect(all.find((c) => c.status === 'offered')?.count).toBe(1)
      await parity(grace, { entityId: w.parkview.id })
      await parity(grace, { projectId: w.vg.id })
      const funmi = await parity(await w.ctxOf(w.funmi.user))
      expect(funmi.reduce((n, c) => n + c.count, 0)).toBe(1)
      await parity(await w.ctxOf(w.halima.user))
    }))
})
