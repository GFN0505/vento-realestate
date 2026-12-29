import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { billApprovalPlugin } from './approvals'
import { billsWorld } from './bills.test-world'
import { previewOn } from './wht.test-world'

// The WHT preview (Finance slice 8 plan §2, §11 "WHT preview"): today's seeded rule per line,
// doubled by the no-TIN rule when the vendor has no TIN; a category with no rule on the day is
// missing, never 0%; None has no line. The rules are seeded unverified, so the preview says so.
// Rates come from statutory_rules (0108); the figures below are what those rows give.

const T = { timeout: 120_000 }

describe('WHT preview', () => {
  it('2% on supply of goods with a TIN; doubled to 4% without one', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const made = await w.client().finance.bills.create(w.poBill())
      expect(made.whtPreview).toMatchObject({
        asOf: lagosTodayIso(),
        lines: [
          {
            position: 1,
            category: 'supply_goods',
            rate: '4.0000',
            doubled: true,
            amount: '784000.00',
            missing: false,
          },
        ],
        total: '784000.00',
        verified: false,
        note: 'Worked out again on the payment date.',
      })
      await tx.execute(sql`update contacts set tin = '20417765-0001'
        where organization_id = ${w.org.id} and id = ${w.bua.id}`)
      const withTin = await w.client().finance.bills.get({ id: made.id })
      expect(withTin.whtPreview?.lines[0]).toMatchObject({
        rate: '2.0000',
        doubled: false,
        amount: '392000.00',
      })
      const described = await billApprovalPlugin.describe(tx, await w.ctx(w.org.owner), {
        billId: made.id,
        version: made.version,
        vatOnCosts: 'add_to_cost',
      })
      expect(described.summary.changes).toContainEqual(
        expect.objectContaining({
          field: 'WHT line 1',
          after: "WHT about ₦392,000.00 · 2% supply of goods at today's rule",
        }),
      )
    }),
  )

  it('no rule on the day is missing, never 0%; None has no line', T, () =>
    withRollback(async (tx) => {
      const vendor = { resident: true, taxId: true }
      const lines = [
        { position: 1, whtCategory: 'supply_goods' as const, amount: '1000.00' },
        { position: 2, whtCategory: 'none' as const, amount: '50.00' },
      ]
      // Before the 2024 regulations took effect (1 Jan 2025) nothing is seeded.
      const before = await previewOn(tx, vendor, lines, '2024-06-30')
      expect(before.lines).toEqual([
        {
          position: 1,
          category: 'supply_goods',
          rate: null,
          doubled: false,
          amount: null,
          missing: true,
        },
      ])
      expect(before.total).toBe('0.00')
      const today = await previewOn(tx, vendor, lines, '2026-12-28')
      expect(today.lines).toHaveLength(1)
      expect(today.lines[0]).toMatchObject({ rate: '2.0000', amount: '20.00', missing: false })
    }),
  )

  it('a non-resident vendor reads the non-resident rule; kobo round half up once', T, () =>
    withRollback(async (tx) => {
      const vendor = { resident: false, taxId: true }
      const p = await previewOn(
        tx,
        vendor,
        [{ position: 1, whtCategory: 'supply_goods', amount: '10.10' }],
        '2026-12-28',
      )
      // 5% (seeded unverified, needs confirmation) of ₦10.10 is ₦0.505: ₦0.51 half up.
      expect(p.lines[0]).toMatchObject({ rate: '5.0000', amount: '0.51' })
    }),
  )

  it('a declared small supplier shows its note only from 2027; before, the rate as usual', T, () =>
    withRollback(async (tx) => {
      const lines = [{ position: 1, whtCategory: 'supply_goods' as const, amount: '1000.00' }]
      const vendor = { resident: true, taxId: true, smallDeclared: true }
      // Decision 0083: the 2026 Regulations exempt a declared small supplier from 1 Jan 2027.
      const dec = await previewOn(tx, vendor, lines, '2026-12-31')
      expect(dec.smallBusinessNote).toBeNull()
      expect(dec.lines[0]).toMatchObject({ rate: '2.0000', amount: '20.00' })
      const jan = await previewOn(tx, vendor, lines, '2027-01-02')
      expect(jan.smallBusinessNote).toBe('BUA Cement declared itself a small company: no WHT.')
      expect(jan.lines[0]).toMatchObject({ amount: '0.00' })
      expect(jan.total).toBe('0.00')
      // Without a tax ID the declaration doesn't count: the no-TIN rule applies.
      const noTin = await previewOn(tx, { ...vendor, taxId: false }, lines, '2027-01-02')
      expect(noTin.smallBusinessNote).toBeNull()
      expect(noTin.lines[0]).toMatchObject({ rate: '4.0000', doubled: true, amount: '40.00' })
    }),
  )
})
