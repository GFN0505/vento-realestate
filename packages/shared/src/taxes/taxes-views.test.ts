import { describe, expect, it } from 'vitest'
import {
  type WhtPeriodFigure,
  whtPayableText,
  whtPeriodRow,
  whtToRemitText,
} from '../ledger/close-words'
import { checkLink, closeCheckKey } from '../ledger/month-lock'
import { exportScheduleInput, taxesDueTile, whtDueRow } from './taxes-schema'
import { remitWhtRowLabel } from './taxes-words'

// Taxes' views (Finance slice 10 plan §5, PR 3): the export's input, the tile's and Home's
// shapes, and the close checklist's WHT words.

const ENTITY = '0190a000-0000-7000-8000-000000000001'
const dec: WhtPeriodFigure = {
  month: '2026-12-01',
  authorityLabel: 'NRS',
  amount: '892000.00',
  dueOn: '2027-01-21',
}
const ogun: WhtPeriodFigure = {
  month: '2026-12-01',
  authorityLabel: 'Ogun State IRS',
  amount: '40000.00',
  dueOn: '2027-01-30',
}
const oct: WhtPeriodFigure & { dueOn: string } = {
  month: '2026-10-01',
  authorityLabel: 'NRS',
  amount: '300000.00',
  dueOn: '2026-11-21',
}
const span = { from: '2026-12-01', through: '2026-12-31', label: 'December 2026' }

describe('the schedule export input', () => {
  it('is a period key', () => {
    expect(
      exportScheduleInput.safeParse({
        entityId: ENTITY,
        month: '2026-12',
        authority: 'nrs',
        state: null,
      }).success,
    ).toBe(true)
    expect(exportScheduleInput.safeParse({ entityId: ENTITY, month: '2026-13' }).success).toBe(
      false,
    )
  })
})

describe('Taxes due next and Home’s rows', () => {
  it('take plain money and a nullable next', () => {
    const tile = {
      next: null,
      overdueNgn: '0.00',
      overdueCount: 0,
      moreNgn: '0.00',
      lastRemittedOn: '2027-01-15',
      perCompany: [],
    }
    expect(taxesDueTile.safeParse(tile).success).toBe(true)
    expect(taxesDueTile.safeParse({ ...tile, moreNgn: '1.5' }).success).toBe(false)
    expect(
      whtDueRow.safeParse({
        key: { entityId: ENTITY, month: '2026-12', authority: 'nrs', state: null },
        label: remitWhtRowLabel('2026-12-01', '892000.00', 'NRS'),
        companyName: 'Victoria Gardens Dev. Ltd',
        amount: '892000.00',
        dueOn: '2027-01-21',
        dueWords: 'Due 21 Jan 2027',
        overdue: false,
      }).success,
    ).toBe(true)
  })

  it('label the row as Home reads it', () => {
    expect(remitWhtRowLabel('2026-12-01', '892000.00', 'NRS')).toBe(
      'Remit December WHT · ₦892,000.00 to the NRS',
    )
  })
})

describe('the close checklist’s WHT items', () => {
  it('appends the keys and links to Taxes', () => {
    // Later slices append their own items, so look for the pair rather than the tail.
    const at = closeCheckKey.options.indexOf('wht_to_remit')
    expect(closeCheckKey.options.slice(at, at + 2)).toEqual(['wht_to_remit', 'wht_payable'])
    expect(checkLink.safeParse({ kind: 'taxes', entityId: ENTITY, month: '2026-12' }).success).toBe(
      true,
    )
    expect(checkLink.safeParse({ kind: 'taxes', entityId: ENTITY, month: 'Dec' }).success).toBe(
      false,
    )
  })

  it('words WHT ready to remit: overdue first, then waiting reversals, then the month’s figures', () => {
    // Each overdue period is a row of its own: the words give the total.
    expect(whtToRemitText(span, [oct], 0, [dec])).toBe('₦300,000.00 not remitted by its due date')
    expect(whtToRemitText(span, [oct, oct], 0, [])).toBe(
      '₦600,000.00 not remitted by their due dates',
    )
    expect(whtToRemitText(span, [], 2, [dec])).toBe(
      '2 payment reversals with WHT waiting for approval in December 2026',
    )
    expect(whtToRemitText(span, [], 0, [dec, ogun])).toBe(
      '₦892,000.00 to the NRS by 21 Jan 2027 · ₦40,000.00 to the Ogun State IRS by 30 Jan 2027',
    )
    expect(whtToRemitText(span, [], 0, [])).toBe('Nothing left to remit for December 2026.')
    // A period with no due-date rule is still shown, undated.
    expect(whtToRemitText(span, [], 0, [{ ...oct, dueOn: null }])).toBe(
      '₦300,000.00 to the NRS, due date not set',
    )
    expect(whtPeriodRow(oct)).toBe('October 2026 · NRS · due 21 Nov 2026')
    expect(whtPeriodRow({ ...oct, dueOn: null })).toBe('October 2026 · NRS')
  })

  it('words WHT payable', () => {
    expect(whtPayableText(0, '0.00')).toBe('WHT payable agrees with payments and remittances.')
    expect(whtPayableText(1, '392000.00')).toBe(
      '1 vendor differs from payments and remittances · ₦392,000.00',
    )
    expect(whtPayableText(3, '10.00')).toBe(
      '3 vendors differ from payments and remittances · ₦10.00',
    )
  })
})
