import { describe, expect, it } from 'vitest'
import { status } from '../journals/journals.fixture'
import { tb, tbRow } from './tb.fixture'
import { TB_PAGE_SIZE, tbInput, validateTbSearch } from './tb-search'
import { balancedText, ledgerSearch, notLockedLine, openingLine, tbGroups } from './tb-words'

const ENTITY = '0190a000-0000-7000-8000-000000000001'

describe('trial balance words and address', () => {
  it('names the books’ first day only when the opening stands there', () => {
    expect(openingLine(tb())).toBe("Opening at 1 Dec 2026, the books' first day")
    expect(openingLine(tb({ from: '2027-01-01' }))).toBe('Opening at 1 Jan 2027')
  })

  it('stops saying a month is open only once it is locked through the day asked', () => {
    const lockedMid = tb({ asAt: '2026-12-31', books: status({ lockedThrough: '2026-12-30' }) })
    expect(notLockedLine(lockedMid)).toBe(
      "December 2026 isn't locked yet. Figures can still change.",
    )
    const locked = tb({ asAt: '2026-12-31', books: status({ lockedThrough: '2026-12-31' }) })
    expect(notLockedLine(locked)).toBeNull()
  })

  it('names February in a leap year', () => {
    expect(notLockedLine(tb({ asAt: '2028-02-29' }))).toBe(
      "February 2028 isn't locked yet. Figures can still change.",
    )
  })

  it('says a one-kobo difference rather than rounding it away', () => {
    const totals = { ...tb().totals, closingDr: '100.01', closingCr: '100.00' }
    expect(balancedText({ totals, balanced: false })).toBe('Debits and credits differ by ₦0.01.')
  })

  it('opens a row’s ledger for the trial balance’s own days', () => {
    expect(ledgerSearch(tb({ from: '2027-03-01', asAt: '2027-03-31' }), 'a1')).toMatchObject({
      account: 'a1',
      from: '2027-03-01',
      to: '2027-03-31',
    })
  })

  it('indents a child only when its parent is listed, in class order', () => {
    const parent = tbRow({ id: 'p', code: '1100', name: 'Bank', cls: 'asset' })
    const child = tbRow({ id: 'c', code: '1100-01', name: 'Wema', cls: 'asset', parentId: 'p' })
    const income = tbRow({ id: 'i', code: '4000', name: 'Sales', cls: 'income' })
    const groups = tbGroups([income, parent, child])
    expect(groups.map((g) => g.label)).toEqual(['Assets', 'Income'])
    expect(groups[0]?.rows.map((r) => r.child)).toEqual([false, true])
    expect(tbGroups([child])[0]?.rows[0]?.child).toBe(false)
  })

  it('reads the address with safe defaults', () => {
    expect(validateTbSearch({ asAt: '1899-12-31', period: 'year', show: 'x', page: 0 })).toEqual({})
    expect(validateTbSearch({ asAt: '2027-02-29' }).asAt).toBeUndefined()
    expect(validateTbSearch({ asAt: '2028-02-29' }).asAt).toBe('2028-02-29')
    expect(tbInput(ENTITY, {}, '2026-12-25')).toEqual({
      entityId: ENTITY,
      asAt: '2026-12-25',
      period: 'year',
      show: 'with_balance',
      page: 1,
      pageSize: TB_PAGE_SIZE,
    })
  })
})
