import { ORPCError } from '@orpc/client'
import { describe, expect, it } from 'vitest'
import { ENTITY, FILE, unbilledFixture, VENDOR, vendorTaxFixture } from './bill.fixture'
import { createBillInput, refusalKey } from './bill-input'
import { type BillForm, emptyForm, freeLine, poLines } from './bill-values'

const vendor = vendorTaxFixture()
const goods = unbilledFixture()
const ctx = {
  vendorId: VENDOR,
  vatRegistered: true,
  vatRate: '7.5000',
  poLines: goods.lines,
  poReference: 'PO-0007',
  invoiceFileId: FILE,
}

function form(patch: Partial<BillForm> = {}): BillForm {
  return {
    ...emptyForm('2026-12-29'),
    purchaseOrderId: goods.purchaseOrder.id,
    invoiceNumber: 'BUA-INV-55821',
    invoiceDate: '2026-12-20',
    billDate: '2026-12-20',
    dueDate: '2027-01-19',
    invoiceTotal: '4214000.00',
    lines: poLines(goods.lines, vendor),
    ...patch,
  }
}

describe('New bill input', () => {
  it('sends the shared input with money as text', () => {
    const out = createBillInput(ENTITY, form(), ctx)
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.input).toMatchObject({
      entityId: ENTITY,
      vendorId: VENDOR,
      invoiceTotal: '4214000.00',
      invoiceFileId: FILE,
      lines: [{ kind: 'po', quantity: '800', rate: '4900.00', vat: 'standard' }],
    })
  })

  it('refuses more than is received and not billed, in the shared words', () => {
    const [line] = form().lines
    const out = createBillInput(
      ENTITY,
      form({ lines: line ? [{ ...line, quantity: '900' }] : [] }),
      ctx,
    )
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.problems['lines.0.quantity']).toMatch(/800/)
  })

  it('asks why when a VAT-registered vendor has a line without VAT', () => {
    const [line] = form().lines
    const out = createBillInput(
      ENTITY,
      form({ lines: line ? [{ ...line, vat: 'none' }] : [], invoiceTotal: '3920000.00' }),
      ctx,
    )
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.problems['lines.0.noVatReason']).toBeTruthy()
  })

  it('refuses an invoice total ₦1.00 or more away from the lines', () => {
    const out = createBillInput(ENTITY, form({ invoiceTotal: '4215000.00' }), ctx)
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.problems.invoiceTotal).toBeTruthy()
  })

  it('puts the schema’s words beside the field', () => {
    const out = createBillInput(
      ENTITY,
      form({ invoiceNumber: '', lines: [{ ...freeLine('project', vendor), amount: '100' }] }),
      ctx,
    )
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.problems.invoiceNumber).toBeTruthy()
    expect(out.problems['lines.0.projectId']).toBeTruthy()
  })
})

describe('Where a refusal belongs', () => {
  const refused = (data: unknown) =>
    new ORPCError('CONFLICT', { message: 'No', data: { reason: 'x', ...(data as object) } })

  it('puts a line’s refusal on that line', () => {
    expect(refusalKey(refused({ field: 'quantity', position: 2 }))).toBe('lines.1.quantity')
    expect(refusalKey(refused({ field: 'reason', position: 1 }))).toBe('lines.0.noVatReason')
  })

  it('puts the invoice’s on its field, and the rest above the buttons', () => {
    expect(refusalKey(refused({ field: 'invoiceNumber' }))).toBe('invoiceNumber')
    expect(refusalKey(refused({ field: 'invoiceFile' }))).toBe('invoiceFile')
    expect(refusalKey(refused({}))).toBeNull()
    expect(refusalKey(new Error('offline'))).toBeNull()
  })
})
