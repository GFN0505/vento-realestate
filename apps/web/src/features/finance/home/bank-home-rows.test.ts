import { describe, expect, it } from 'vitest'
import { financeQueueRows } from './finance-home-words'

describe("Finance home's bank-first items", () => {
  it('puts transfers to check after Unmatched money in, amber once any waited over 3 days', () => {
    const rows = financeQueueRows({
      refundsDue: [],
      unmatched: { count: 1, naira: '500.00' },
      transfersToCheck: { count: 3, stale: 1, full: 0 },
      paidTwice: { count: 1 },
    })
    expect(rows.map((r) => r.kind)).toEqual(['unmatched', 'transfers', 'paid-twice'])
    expect(rows[1]).toMatchObject({
      title: '3 transfers to check',
      due: { text: '1 over 3 days', tone: 'amber' },
      action: 'Check transfers',
    })
    expect(rows[2]).toMatchObject({
      title: '1 sale may have been paid twice',
      action: 'Check payments',
    })
  })

  it('says when a buyer can tell us no more, and stays quiet while all are fresh', () => {
    const [full] = financeQueueRows({
      refundsDue: [],
      transfersToCheck: { count: 5, stale: 0, full: 1 },
    })
    expect(full?.meta).toBe(
      "Buyers who say they sent a bank transfer · 1 buyer can't tell you about more",
    )
    expect(full?.due).toEqual({ text: 'Waiting', tone: 'amber' })
    const [fresh] = financeQueueRows({
      refundsDue: [],
      transfersToCheck: { count: 1, stale: 0, full: 0 },
    })
    expect(fresh).toMatchObject({ title: '1 transfer to check', due: { tone: 'slate' } })
  })
})
