import { describe, expect, it } from 'vitest'
import { billInput, listBillsInput, updateBillInput, updateVendorTaxInput } from './schema'

const ID = '01936f5e-7c1a-7b2c-8d3e-4f5a6b7c8d9e'

const base = {
  entityId: ID,
  vendorId: ID,
  purchaseOrderId: ID,
  invoiceNumber: ' BUA-INV-55821 ',
  invoiceDate: '2026-12-03',
  billDate: '2026-12-03',
  dueDate: '2027-01-02',
  invoiceTotal: '21070000',
  invoiceFileId: null,
  lines: [
    {
      kind: 'po',
      purchaseOrderLineId: ID,
      quantity: '2000',
      rate: '9800',
      vat: 'standard',
      whtCategory: 'supply_goods',
    },
  ],
}

const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.error?.issues.map((i) => i.message) ?? []

describe('bill input', () => {
  it('takes a bill from a PO, normalising money, quantity and the invoice number', () => {
    const parsed = billInput.parse(base)
    expect(parsed.invoiceNumber).toBe('BUA-INV-55821')
    expect(parsed.invoiceTotal).toBe('21070000.00')
    expect(parsed.lines[0]).toMatchObject({ quantity: '2000.000', rate: '9800.00' })
  })

  it('refuses a bill date or due date before the invoice date', () => {
    const r = billInput.safeParse({ ...base, billDate: '2026-12-02', dueDate: '2026-12-01' })
    expect(messages(r)).toEqual([
      'Book the bill on or after its invoice date.',
      'Pick a due date on or after the invoice date.',
    ])
  })

  it('refuses PO lines without a PO', () => {
    const r = billInput.safeParse({ ...base, purchaseOrderId: null })
    expect(messages(r)).toEqual(['Pick the purchase order for these lines.'])
  })

  it('refuses a zero quantity, a zero amount and an empty bill', () => {
    const zero = { ...base.lines[0], quantity: '0' }
    expect(messages(billInput.safeParse({ ...base, lines: [zero] }))).toEqual([
      'Enter a quantity above 0',
    ])
    expect(messages(billInput.safeParse({ ...base, invoiceTotal: '0' }))).toEqual([
      'Enter an amount above 0',
    ])
    expect(messages(billInput.safeParse({ ...base, lines: [] }))).toEqual(['Add at least one line'])
  })

  it('keeps a no-VAT reason only on a no-VAT line', () => {
    const line = { ...base.lines[0], noVatReason: 'Exempt supply' }
    expect(messages(billInput.safeParse({ ...base, lines: [line] }))).toEqual([
      'Leave the reason out when VAT is charged.',
    ])
    const none = { ...line, vat: 'none' }
    expect(billInput.safeParse({ ...base, lines: [none] }).success).toBe(true)
  })

  it('refuses VAT on an old-books line: it has no VAT field', () => {
    const oldBooks = {
      kind: 'old_books',
      description: 'INV-0091 from before the books',
      amount: '3500000',
      whtCategory: 'supply_goods',
      vat: 'standard',
    }
    expect(billInput.safeParse({ ...base, purchaseOrderId: null, lines: [oldBooks] }).success).toBe(
      false,
    )
  })

  it('updates with the id and version instead of the company', () => {
    const { entityId: _company, ...rest } = base
    expect(updateBillInput.safeParse({ ...rest, id: ID, version: 1 }).success).toBe(true)
    expect(updateBillInput.safeParse({ ...base, id: ID, version: 1 }).success).toBe(false)
  })

  it('lists To pay by default', () => {
    expect(listBillsInput.parse({})).toMatchObject({ chip: 'to_pay', page: 1, pageSize: 25 })
  })
})

describe('vendor tax input', () => {
  it('sets, keeps or removes a tax ID', () => {
    const v = { vendorId: ID, version: 1, resident: true, state: 'Lagos', smallBusiness: false }
    for (const taxId of [
      { action: 'keep' },
      { action: 'remove' },
      { action: 'set', form: 'nin', number: '70123453921' },
    ]) {
      expect(updateVendorTaxInput.safeParse({ ...v, taxId }).success).toBe(true)
    }
    expect(
      updateVendorTaxInput.safeParse({ ...v, taxId: { action: 'set', form: 'tin' } }).success,
    ).toBe(false)
  })
})
