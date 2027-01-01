import { subscriptionRef } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { subscriptions } from '@/db/schema'
import { DEPOSIT } from '@/modules/payments/receipts.test-world'
import type { TestUser } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { statementsWorld } from './statements.test-world'

// Confirm and Match on committed data, on real connections (Finance slice 14 plan §9 "Races"):
// two people confirming one line, and a line matched while another person records the same money
// by hand. One receipt each time; the other is told it was matched or skipped. A wrong lock order
// would deadlock (40P01).

const T = { timeout: 120_000 }

const apiOf = (orgId: string, user: TestUser) =>
  clientAs(db, user, { activeOrganizationId: orgId }).client

const committed = () =>
  db.transaction(async (tx) => {
    const w = await statementsWorld(tx)
    const [s] = await tx
      .select({ number: subscriptions.number })
      .from(subscriptions)
      .where(eq(subscriptions.id, w.sale))
    const id = await w.importLines(
      [{ narration: `TRF ${subscriptionRef(s?.number ?? 0)}`, credit: DEPOSIT }],
      { closing: '0.00' },
    )
    const line = await w.only(id)
    const digest = await w.digestOf(id, line.id)
    // What Record receipt would send for the deposit, read now.
    const byHand = await w.input(w.sale, DEPOSIT)
    return { w, id, line, digest, byHand }
  })

const receiptsOf = async (subscriptionId: string) =>
  (
    await db.execute<{ n: number }>(sql`select count(*)::int as n from receipts
      where subscription_id = ${subscriptionId} and status <> 'reversed'`)
  ).rows[0]?.n ?? 0

describe('two people confirming one line', T, () => {
  it('give one receipt', async () => {
    const { w, line, digest } = await committed()
    const input = { lineIds: [line.id], expected: { [line.id]: digest } }
    const [a, b] = await Promise.all([
      apiOf(w.org.id, w.tunde.user).statements.confirm(input),
      apiOf(w.org.id, w.aisha.user).statements.confirm(input),
    ])
    expect(a.done.length + b.done.length).toBe(1)
    expect(a.skipped.length + b.skipped.length).toBe(1)
    expect(await receiptsOf(w.sale)).toBe(1)
  })

  it('and a match beside a receipt typed by hand for the deposit: both stand, nothing doubles', async () => {
    const { w, line, byHand } = await committed()
    const tunde = apiOf(w.org.id, w.tunde.user)
    const p = await tunde.statements.matchPreview({ lineId: line.id, subscriptionId: w.sale })
    const results = await Promise.allSettled([
      tunde.statements.matchLine({
        lineId: line.id,
        subscriptionId: w.sale,
        expectedAllocation: p.digest,
      }),
      apiOf(w.org.id, w.aisha.user).finance.receipts.record(byHand),
    ])
    // Whichever is second meets the other's allocation: refused with allocation_changed.
    const ok = results.filter((r) => r.status === 'fulfilled').length
    expect(ok).toBeGreaterThanOrEqual(1)
    for (const r of results) {
      if (r.status === 'rejected') {
        expect((r.reason as { data?: { reason?: string } }).data?.reason).toBe('allocation_changed')
      }
    }
    expect(await receiptsOf(w.sale)).toBe(ok)
  })
})
