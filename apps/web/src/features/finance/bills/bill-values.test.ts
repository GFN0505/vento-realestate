import { describe, expect, it } from 'vitest'
import { billFixture, unbilledFixture, vendorTaxFixture } from './bill.fixture'
import {
  type BillForm,
  emptyForm,
  footerOf,
  formFromBill,
  freeLine,
  isMoney,
  lineAmount,
  lineTooLarge,
  lineVat,
  openDayFor,
  poLines,
  sameForm,
  tooLarge,
  vatAgainstPo,
  withInvoiceDate,
} from './bill-values'

const TODAY = '2026-12-29'
const vendor = vendorTaxFixture()
const goods = unbilledFixture()

function form(patch: Partial<BillForm> = {}): BillForm {
  return {
    ...emptyForm('2026-12-29'),
    purchaseOrderId: goods.purchaseOrder.id,
    lines: poLines(goods.lines, vendor),
    ...patch,
  }
}

describe('New bill maths', () => {
  it('starts each PO line at what is received and not billed, at the PO rate', () => {
    const [line] = poLines(goods.lines, vendor)
    expect(line).toMatchObject({
      kind: 'po',
      quantity: '800',
      rate: '4900.00',
      vat: 'standard',
      whtCategory: 'supply_goods',
    })
    expect(line && lineAmount(line)).toBe('3920000.00')
    expect(line && lineVat(line, '7.5000')).toBe('294000.00')
  })

  it('leaves out PO lines with nothing left to bill', () => {
    const done = { ...goods.lines[0], available: '0.000' } as (typeof goods.lines)[number]
    expect(poLines([done], vendor)).toEqual([])
  })

  it('checks the invoice total against the lines within ₦1.00', () => {
    expect(footerOf(form(), '7.5000')).toEqual({ kind: 'empty', lines: '4214000.00' })
    expect(footerOf(form({ invoiceTotal: '4214000.00' }), '7.5000').kind).toBe('matches')
    expect(footerOf(form({ invoiceTotal: '4214000.40' }), '7.5000')).toEqual({
      kind: 'rounding',
      lines: '4214000.00',
      difference: '0.40',
    })
    expect(footerOf(form({ invoiceTotal: '4215000.00' }), '7.5000').kind).toBe('differs')
  })

  it('never puts VAT on an old-books line, nor without a rate', () => {
    const old = { ...freeLine('old_books', vendor), amount: '500000' }
    expect(old.vat).toBe('none')
    expect(lineVat(old, '7.5000')).toBe('0.00')
    const project = { ...freeLine('project', vendor), amount: '100000' }
    expect(lineVat(project, null)).toBe('0.00')
  })

  it('reads a typed amount only when it is money', () => {
    expect(lineAmount({ ...freeLine('account', vendor), amount: '12.345' })).toBeNull()
    expect(lineAmount({ ...freeLine('account', vendor), amount: '0' })).toBeNull()
    expect(lineAmount({ ...freeLine('account', vendor), amount: '1500.5' })).toBe('1500.50')
  })

  it('pre-fills an unregistered vendor with no VAT', () => {
    expect(freeLine('project', vendorTaxFixture({ vatRegistered: false })).vat).toBe('none')
  })
})

describe('VAT against the PO', () => {
  it('is quiet when the bill carries the PO rate', () => {
    expect(vatAgainstPo(form(), '7.5000', goods)).toBeNull()
  })

  it('says both when the rate on the day differs from the PO', () => {
    expect(vatAgainstPo(form(), '10.0000', goods)).toEqual({ bill: '392000.00', po: '294000.00' })
  })
})

describe('Amounts past what a bill can hold', () => {
  const huge = (patch: Partial<BillForm['lines'][number]>) =>
    form({ lines: [{ ...form().lines[0], ...patch } as BillForm['lines'][number]] })

  it('refuses them as typed and never throws while working the footer out', () => {
    expect(isMoney('999999999999.99')).toBe(true)
    expect(isMoney('9999999999999')).toBe(false)
    expect(tooLarge('9999999999999')).toBe(true)
    expect(tooLarge('999999999999.99')).toBe(false)
    const big = huge({ quantity: '99999999999', rate: '999999.00' })
    expect(lineTooLarge(big.lines[0] as BillForm['lines'][number])).toBe(true)
    expect(lineAmount(big.lines[0] as BillForm['lines'][number])).toBeNull()
    expect(() => footerOf(big, '7.5000')).not.toThrow()
    expect(() => vatAgainstPo(big, '7.5000', goods)).not.toThrow()
    expect(vatAgainstPo(big, '7.5000', goods)).toBeNull()
  })

  it('says the total is too large when the lines together pass the limit', () => {
    const line = { ...freeLine('project', vendor), amount: '999999999999.00' }
    const two = form({ purchaseOrderId: null, lines: [line, { ...line, key: 'b' }] })
    expect(footerOf(two, '7.5000')).toEqual({ kind: 'too_large' })
  })
})

describe('The dates', () => {
  const books = { ledgerStartOn: '2026-01-01', lockedThrough: '2026-11-30' }

  it('books on the invoice date unless it is before the start or in a locked month', () => {
    expect(openDayFor('2026-12-20', books, TODAY)).toBe('2026-12-20')
    expect(openDayFor('2026-11-15', books, TODAY)).toBe('2026-12-01')
    expect(
      openDayFor('2025-12-15', { ledgerStartOn: '2026-01-01', lockedThrough: null }, TODAY),
    ).toBe('2026-01-02')
  })

  it('never starts after today, even when the books start today', () => {
    const today = { ledgerStartOn: TODAY, lockedThrough: null }
    expect(openDayFor('2026-12-20', today, TODAY)).toBe(TODAY)
  })

  it('moves the bill date and due date with the invoice date until someone sets them', () => {
    const moved = withInvoiceDate(form(), '2026-12-20', books, TODAY)
    expect(moved).toMatchObject({ billDate: '2026-12-20', dueDate: '2027-01-19' })
    const set = withInvoiceDate(
      { ...form(), billDateSet: true, billDate: '2026-12-28' },
      '2026-12-20',
      books,
      TODAY,
    )
    expect(set).toMatchObject({ billDate: '2026-12-28', dueDate: '2027-01-19' })
  })

  it('keeps the dates while the invoice date is half typed', () => {
    const start = form()
    expect(withInvoiceDate(start, '2026-1', books, TODAY)).toMatchObject({
      invoiceDate: '2026-1',
      billDate: start.billDate,
      dueDate: start.dueDate,
    })
  })
})

describe('A draft in the form', () => {
  it('comes back as it was saved, and counts as unchanged', () => {
    const a = formFromBill(billFixture())
    expect(a).toMatchObject({
      invoiceNumber: 'BUA-INV-55821',
      invoiceTotal: '4214000.00',
      billDateSet: true,
    })
    expect(a.lines[0]).toMatchObject({ kind: 'po', quantity: '800', rate: '4900.00' })
    expect(sameForm(a, formFromBill(billFixture()))).toBe(true)
    expect(sameForm(a, { ...a, note: 'x' })).toBe(false)
  })
})
