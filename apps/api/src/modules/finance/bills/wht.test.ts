import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { engineOn } from './wht.test-world'

// The WHT engine on made-up facts against the seeded rules (0108, 0111; all unverified): the
// small paying company's limit at its edges either side of 1 Jan 2027 (decision 0083), the
// declared small supplier, who receives it, and refusals: a missing rule refuses, never 0%.

const T = { timeout: 120_000 }
const goods = (amount: string) => [{ position: 1, whtCategory: 'supply_goods' as const, amount }]
const withTin = { resident: true, taxId: true }

describe('a small paying company (decision 0083 (a))', () => {
  it('in December 2026: exempt to ₦2,000,000.00 exactly, WHT in full a kobo over', T, () =>
    withRollback(async (tx) => {
      const day = '2026-12-20'
      const at = await engineOn(tx, withTin, goods('2000000.00'), day, { payerSmall: true })
      expect(at).toMatchObject({ wht: '0.00', bank: '2000000.00', refusal: null })
      expect(at.lines[0]).toMatchObject({ exemption: 'small_payer', amount: '0.00' })
      expect(at.smallLimitRuleId).not.toBeNull()
      expect(at.notes[0]).toMatch(/₦2,000,000\.00/)
      const over = await engineOn(tx, withTin, goods('2000000.01'), day, { payerSmall: true })
      expect(over.lines[0]).toMatchObject({ exemption: null, amount: '40000.00' })
      // The month so far counts: ₦1,999,999.99 before and ₦0.01 now is exactly the limit.
      const edge = await engineOn(tx, withTin, goods('0.01'), day, {
        payerSmall: true,
        monthBefore: '1999999.99',
      })
      expect(edge.lines[0]?.exemption).toBe('small_payer')
      // The payment that crosses carries WHT in full, and says why.
      const crossing = await engineOn(tx, withTin, goods('1500000.00'), day, {
        payerSmall: true,
        monthBefore: '1000000.00',
      })
      expect(crossing).toMatchObject({ wht: '30000.00' })
      expect(crossing.notes.join(' ')).toMatch(/₦2,000,000\.00/)
    }),
  )

  it('from 1 Jan 2027 the limit is ₦8,000,000.00', T, () =>
    withRollback(async (tx) => {
      const day = '2027-01-02'
      const in8 = await engineOn(tx, withTin, goods('1500000.00'), day, {
        payerSmall: true,
        monthBefore: '6500000.00',
      })
      expect(in8.lines[0]?.exemption).toBe('small_payer')
      const over = await engineOn(tx, withTin, goods('1500000.01'), day, {
        payerSmall: true,
        monthBefore: '6500000.00',
      })
      expect(over.wht).toBe('30000.00')
    }),
  )

  it('needs the vendor’s tax ID: without one the no-TIN rule applies in full', T, () =>
    withRollback(async (tx) => {
      const w = await engineOn(
        tx,
        { resident: true, taxId: false },
        goods('1000.00'),
        '2026-12-20',
        {
          payerSmall: true,
        },
      )
      expect(w.lines[0]).toMatchObject({ exemption: null, amount: '40.00', multiplier: '2.0000' })
    }),
  )
})

describe('a declared small supplier (decision 0083 (b))', () => {
  it('pays WHT on 31 Dec 2026 and none on 2 Jan 2027, keeping the rule it used', T, () =>
    withRollback(async (tx) => {
      const v = { ...withTin, smallDeclared: true }
      const dec = await engineOn(tx, v, goods('1000.00'), '2026-12-31')
      expect(dec.lines[0]).toMatchObject({ exemption: null, amount: '20.00', multiplier: '1' })
      const jan = await engineOn(tx, v, goods('1000.00'), '2027-01-02')
      expect(jan.lines[0]).toMatchObject({
        exemption: 'small_supplier',
        amount: '0.00',
        multiplier: '0.0000',
      })
      expect(jan.lines[0]?.multiplierRuleId).not.toBeNull()
      expect(jan.wht).toBe('0.00')
    }),
  )
})

describe('a person who somehow carries the declaration', () => {
  it('is not exempt in 2027: the small-company exemption is for companies only', T, () =>
    withRollback(async (tx) => {
      const person = {
        resident: true,
        taxId: true,
        kind: 'individual' as const,
        state: 'Lagos' as const,
        smallDeclared: true,
      }
      const w = await engineOn(tx, person, goods('1000.00'), '2027-01-02')
      expect(w.lines[0]).toMatchObject({ exemption: null, amount: '20.00', multiplierRuleId: null })
      expect(w.notes).toEqual([])
    }),
  )
})

describe('who receives it', () => {
  it('the NRS for a company or a non-resident; a resident person’s state', T, () =>
    withRollback(async (tx) => {
      const day = '2026-12-20'
      const company = await engineOn(tx, { resident: false, taxId: true }, goods('100.00'), day)
      expect(company.lines[0]).toMatchObject({ rate: '5.0000', authority: 'nrs', amount: '5.00' })
      const lagos = await engineOn(
        tx,
        { resident: true, taxId: true, kind: 'individual', state: 'Lagos' },
        goods('100.00'),
        day,
      )
      expect(lagos.lines[0]).toMatchObject({ authority: 'state', authorityState: 'Lagos' })
      const abroad = await engineOn(
        tx,
        { resident: false, taxId: true, kind: 'individual' },
        goods('100.00'),
        day,
      )
      expect(abroad.lines[0]).toMatchObject({ authority: 'nrs' })
      const nowhere = await engineOn(
        tx,
        { resident: true, taxId: true, kind: 'individual' },
        goods('100.00'),
        day,
      )
      expect(nowhere.refusal?.reason).toBe('wht_state_missing')
    }),
  )
})

describe('refusals', () => {
  it('no rule on the day refuses the payment, never 0%', T, () =>
    withRollback(async (tx) => {
      const w = await engineOn(tx, withTin, goods('1000.00'), '2024-12-31')
      expect(w.refusal).toMatchObject({ reason: 'wht_rule_missing' })
      expect(w.refusal?.message).toMatch(/31 Dec 2024/)
      expect(w.lines[0]).toMatchObject({ missing: true, rate: null })
      // A small company's limit missing refuses too, never "exempt".
      const small = await engineOn(tx, withTin, goods('1000.00'), '2024-12-31', {
        payerSmall: true,
      })
      expect(small.refusal?.reason).toBe('wht_rule_missing')
    }),
  )

  it('None lines keep nothing back: the bank pays all of it', T, () =>
    withRollback(async (tx) => {
      const w = await engineOn(
        tx,
        { resident: true, taxId: false },
        [{ position: 1, whtCategory: 'none', amount: '500.00' }],
        '2026-12-20',
      )
      expect(w).toMatchObject({ wht: '0.00', bank: '500.00', refusal: null, notes: [] })
      expect(w.lines[0]?.exemption).toBe('none_category')
    }),
  )
})
