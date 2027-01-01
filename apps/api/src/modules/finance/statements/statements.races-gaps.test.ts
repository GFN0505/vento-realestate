import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { TODAY } from '@/modules/sales/sales.test-world'
import type { TestUser } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { statementsWorld } from './statements.test-world'

// Finance slice 14 PR 1 (plan §9 "Races"), on committed data: overlapping imports at once,
// Undo against a match, and two lines for one receipt. No doubles and no deadlock.

const T = { timeout: 120_000 }

const apiOf = (orgId: string, user: TestUser) =>
  clientAs(db, user, { activeOrganizationId: orgId }).client

const count = async (q: ReturnType<typeof sql>) =>
  (await db.execute<{ n: number }>(q)).rows[0]?.n ?? 0

describe('overlapping imports at once', T, () => {
  it('keep each line once', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => ({
      narration: `L${i}`,
      credit: `${i + 1}.00`,
    }))
    const { w, a, b } = await db.transaction(async (tx) => {
      const w = await statementsWorld(tx)
      const a = await w.stage(lines)
      const b = await w.stage(lines.slice(10), { user: w.aisha.user })
      return { w, a, b }
    })
    const results = await Promise.allSettled([
      apiOf(w.org.id, w.tunde.user).statements.import({
        jobId: a,
        periodTo: TODAY,
        closingBalance: '0.00',
      }),
      apiOf(w.org.id, w.aisha.user).statements.import({
        jobId: b,
        periodTo: TODAY,
        closingBalance: '0.00',
      }),
    ])
    expect(results[0].status).toBe('fulfilled')
    expect(
      await count(sql`select count(*)::int as n from bank_statement_lines
        where organization_id = ${w.org.id}`),
    ).toBe(30)
  })
})

describe('Undo against a match', T, () => {
  it('ends either matched and kept, or undone with no receipt', async () => {
    const { w, id, line } = await db.transaction(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([{ narration: 'NIP', credit: '1,000.00' }], {
        closing: '0.00',
      })
      return { w, id, line: await w.only(id) }
    })
    const api = apiOf(w.org.id, w.tunde.user).statements
    const p = await api.matchPreview({ lineId: line.id, subscriptionId: w.sale })
    const [m, u] = await Promise.allSettled([
      api.matchLine({ lineId: line.id, subscriptionId: w.sale, expectedAllocation: p.digest }),
      apiOf(w.org.id, w.aisha.user).statements.undo({ statementId: id }),
    ])
    expect([m.status, u.status].filter((s) => s === 'fulfilled')).toHaveLength(1)
    const made = await count(sql`select count(*)::int as n from receipts
      where organization_id = ${w.org.id}`)
    expect(made).toBe(m.status === 'fulfilled' ? 1 : 0)
  })
})

describe('two lines linked to one receipt at once', T, () => {
  it('link only one', async () => {
    const { w, ids, receiptId } = await db.transaction(async (tx) => {
      const w = await statementsWorld(tx)
      const made = await w.record(w.tunde.user, w.sale, '1000.00')
      const id = await w.importLines(
        [
          { narration: 'ONE', credit: '1,000.00' },
          { narration: 'TWO', credit: '1,000.00' },
        ],
        { closing: '0.00' },
      )
      return { w, ids: (await w.lines(id)).map((l) => l.id), receiptId: made.receipt.id }
    })
    const results = await Promise.allSettled(
      [w.tunde.user, w.aisha.user].map((u, i) =>
        apiOf(w.org.id, u).statements.link({ lineId: ids[i] ?? '', receiptId }),
      ),
    )
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(lost.reason).toMatchObject({ code: 'CONFLICT' })
  })
})
