import type { OverdueRow, OverdueTotals } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  bucketBadge,
  currencyLine,
  lastContactLines,
  localTimeText,
  ngnBeside,
  oldestText,
  overdueText,
  totalsLine,
  wholeNaira,
} from './overdue-words'

const totals = (patch: Partial<OverdueTotals> = {}): OverdueTotals => ({
  amountNgnApprox: '12600000.00',
  approximate: false,
  buyers: 1,
  sales: 1,
  byCurrency: [{ currency: 'NGN', amount: '12600000.00', sales: 1 }],
  ...patch,
})

describe('the overdue header', () => {
  it('reads the naira total and the buyers', () => {
    expect(totalsLine(totals())).toBe('₦12,600,000 overdue · 1 buyer')
    expect(currencyLine(totals())).toBeNull()
  })

  it('marks the total "≈" with a foreign sale in it, and lists each currency under it', () => {
    const mixed = totals({
      amountNgnApprox: '20195000.00',
      approximate: true,
      buyers: 2,
      byCurrency: [
        { currency: 'NGN', amount: '12600000.00', sales: 1 },
        { currency: 'GBP', amount: '4900.00', sales: 1 },
      ],
    })
    expect(totalsLine(mixed)).toBe('≈ ₦20,195,000 overdue · 2 buyers')
    expect(currencyLine(mixed)).toBe('₦12,600,000.00 · £4,900.00')
  })

  it('rounds whole naira half up, from the string', () => {
    expect(wholeNaira('999.49')).toBe('₦999')
    expect(wholeNaira('999.50')).toBe('₦1,000')
    expect(wholeNaira('123456789012345678.99')).toBe('₦123,456,789,012,345,679')
  })
})

const row = (patch: Partial<OverdueRow> = {}) =>
  ({
    rows: 3,
    amount: '12600000.00',
    amountNgnApprox: '12600000.00',
    currency: 'NGN',
    oldestDueOn: '2026-10-01',
    days: 75,
    bucket: '61-90',
    promiseOn: null,
    lastContact: null,
    ...patch,
  }) as OverdueRow

describe('an overdue row', () => {
  it('says how many instalments, how much and since when', () => {
    expect(overdueText(row())).toBe('3 instalments · ₦12,600,000.00')
    expect(overdueText(row({ rows: 1 }))).toBe('1 instalment · ₦12,600,000.00')
    expect(oldestText(row())).toBe('1 Oct 2026 · 75 days')
    expect(ngnBeside(row())).toBeNull()
  })

  it('shows the naira equivalent beside a foreign amount', () => {
    const gbp = row({ currency: 'GBP', amount: '4900.00', amountNgnApprox: '9800000.00' })
    expect(overdueText(gbp)).toBe('3 instalments · £4,900.00')
    expect(ngnBeside(gbp)).toBe('≈ ₦9,800,000')
  })

  it('colours under 31 days amber and later rose, never by colour alone', () => {
    expect(bucketBadge('1-30')).toEqual({ tone: 'amber', label: '1–30 days' })
    expect(bucketBadge('61-90')).toEqual({ tone: 'rose', label: '61–90 days' })
    expect(bucketBadge('90+')).toEqual({ tone: 'rose', label: '90+ days' })
  })

  it('says the last contact, with the promise on its own line', () => {
    expect(lastContactLines(row())).toEqual({ first: '—', promise: null })
    expect(
      lastContactLines(
        row({
          lastContact: { kind: 'call', at: '2026-12-12T09:00:00Z', outcome: 'promised_to_pay' },
          promiseOn: '2026-12-20',
        }),
      ),
    ).toEqual({ first: 'Called 12 Dec', promise: 'Promised 20 Dec' })
    expect(
      lastContactLines(
        row({ lastContact: { kind: 'call', at: '2026-12-12T09:00:00Z', outcome: 'no_answer' } }),
      ),
    ).toEqual({ first: 'Called 12 Dec · No answer', promise: null })
    expect(
      lastContactLines(row({ lastContact: { kind: 'reminder', at: '2026-12-14T09:00:00Z' } })),
    ).toEqual({ first: 'Reminder 14 Dec', promise: null })
  })

  it('gives a buyer abroad their local time, and nothing for Lagos', () => {
    const noon = new Date('2026-12-15T12:00:00Z')
    expect(localTimeText('Europe/London', noon)).toBe('12:00 pm in London')
    expect(localTimeText('America/New_York', noon)).toBe('7:00 am in New York')
    expect(localTimeText('Africa/Lagos', noon)).toBeNull()
    expect(localTimeText(null, noon)).toBeNull()
    expect(localTimeText('Not/A_Zone', noon)).toBeNull()
  })
})
