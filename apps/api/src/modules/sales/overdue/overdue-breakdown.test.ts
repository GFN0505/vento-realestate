import { listOverdueInput, OVERDUE_BUCKETS } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '@/access/context'
import { withRollback } from '@/test/db'
import { TODAY } from '../sales.test-world'
import { overdueWorld } from './overdue.test-world'
import { overdueBreakdown } from './overdue-breakdown'
import { listOverdue } from './overdue-read'

// Ask's overdue seam (plan ask-brick-1 §7): every split equals Overdue buyers' header with the
// same chip or filter, for an unlimited, a company-limited and a project-limited member.

async function parity(ctx: ServiceContext, f: { entityId?: string; projectId?: string } = {}) {
  const list = (extra: object) =>
    listOverdue(ctx, listOverdueInput.parse({ ...f, ...extra, pageSize: 1 }), TODAY)
  const b = await overdueBreakdown(ctx, f, TODAY)
  expect(b.totals).toEqual((await list({})).totals)
  for (const bucket of OVERDUE_BUCKETS) {
    const row = b.byBucket.find((x) => x.bucket === bucket)
    const page = await list({ bucket })
    if (page.total === 0) expect(row).toBeUndefined()
    else expect(row?.totals).toEqual(page.totals)
  }
  for (const p of b.byProject) {
    expect(p.totals).toEqual((await list({ projectId: p.projectId })).totals)
  }
  for (const s of b.bySegment) {
    if (s.segment) expect(s.totals).toEqual((await list({ segment: s.segment })).totals)
  }
  const sum = (xs: { totals: { sales: number } }[]) => xs.reduce((n, x) => n + x.totals.sales, 0)
  expect(sum(b.byBucket)).toBe(b.totals.sales)
  expect(sum(b.byProject)).toBe(b.totals.sales)
  expect(sum(b.bySegment)).toBe(b.totals.sales)
  return b
}

describe('overdueBreakdown', { timeout: 30_000 }, () => {
  it('matches Overdue buyers for everyone, a company and a project, and for limited members', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const grace = await w.ctxOf(w.grace.user)
      const all = await parity(grace)
      expect(all.totals.sales).toBe(3)
      expect(all.byProject.map((p) => p.name).sort()).toEqual([
        'Parkview Residences',
        'Victoria Gardens Phase 2',
      ])
      await parity(grace, { entityId: w.parkview.id })
      await parity(grace, { projectId: w.vg.id })
      const funmi = await parity(await w.ctxOf(w.funmi.user))
      expect(funmi.byProject.map((p) => p.name)).toEqual(['Parkview Residences'])
      const halima = await w.ctxOf(w.halima.user)
      const hb = await overdueBreakdown(halima, {}, TODAY)
      expect(hb.byProject.map((p) => p.name)).toEqual(
        (await listOverdue(halima, listOverdueInput.parse({}), TODAY)).total
          ? ['Victoria Gardens Phase 2']
          : [],
      )
    }))
})
