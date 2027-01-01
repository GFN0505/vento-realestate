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
    expect(ok).toBe(1)
    for (const r of results) {
      if (r.status === 'rejected') {
        expect((r.reason as { data?: { reason?: string } }).data?.reason).toBe('allocation_changed')
      }
    }
    expect(await receiptsOf(w.sale)).toBe(1)
  })
})

describe('a line and a receipt reversal at once', T, () => {
  it('a link racing the reversal of its receipt ends unmatched, never linked to reversed money', async () => {
    const { w, id } = await db.transaction(async (tx) => {
      const w = await statementsWorld(tx)
      const r = await w.record(w.tunde.user, w.sale, '1000000.00')
      const id = await w.importLines([{ narration: 'NIP', credit: '1,000,000.00' }], {
        closing: '0.00',
      })
      return { w: { ...w, receiptId: r.receipt.id }, id }
    })
    const [line] = (
      await db.execute<{ id: string }>(sql`select id from bank_statement_lines
        where statement_id = ${id}`)
    ).rows
    if (!line) throw new Error('a line')
    const tunde = apiOf(w.org.id, w.tunde.user)
    const out = await tunde.finance.receipts.reverse({
      id: w.receiptId,
      reason: 'wrong_subscription',
      note: 'Wrong buyer',
    })
    if (out.status !== 'pending') throw new Error('expected pending')
    const results = await Promise.allSettled([
      tunde.statements.link({ lineId: line.id, receiptId: w.receiptId }),
      apiOf(w.org.id, w.aisha.user).approvals.decide({
        requestId: out.requestId,
        decision: 'approve',
      }),
    ])
    const [link, approve] = results
    expect(approve?.status).toBe('fulfilled')
    if (link?.status === 'rejected') {
      expect((link.reason as { data?: { reason?: string } }).data?.reason).toBe('not_a_candidate')
    }
    const [after] = (
      await db.execute<{ match: string | null }>(sql`select match::text as match
        from bank_statement_lines where id = ${line.id}`)
    ).rows
    // Linked first and reopened by the reversal, or refused after it: unmatched either way.
    expect(after?.match).toBeNull()
  })

  it('a match beside the reversal of another receipt on the same sale: both go through', async () => {
    const { w, line, receiptId } = await db.transaction(async (tx) => {
      const w = await statementsWorld(tx)
      const r = await w.record(w.tunde.user, w.sale, '1000000.00')
      const id = await w.importLines([{ narration: 'NIP LATER', credit: '2,000,000.00' }], {
        closing: '0.00',
      })
      return { w, line: await w.only(id), receiptId: r.receipt.id }
    })
    const tunde = apiOf(w.org.id, w.tunde.user)
    const out = await tunde.finance.receipts.reverse({
      id: receiptId,
      reason: 'recalled_by_bank',
      note: 'Bounced',
    })
    if (out.status !== 'pending') throw new Error('expected pending')
    const results = await Promise.allSettled([
      (async () => {
        const p = await tunde.statements.matchPreview({ lineId: line.id, subscriptionId: w.sale })
        return tunde.statements.matchLine({
          lineId: line.id,
          subscriptionId: w.sale,
          expectedAllocation: p.digest,
        })
      })(),
      apiOf(w.org.id, w.aisha.user).approvals.decide({
        requestId: out.requestId,
        decision: 'approve',
      }),
    ])
    const reasons = results.map((r) =>
      r.status === 'fulfilled' ? 'ok' : (r.reason as { data?: { reason?: string } }).data?.reason,
    )
    // No deadlock: the reversal always lands; the match lands or met a moved allocation.
    expect(reasons[1]).toBe('ok')
    expect(['ok', 'allocation_changed']).toContain(reasons[0])
  })
})
