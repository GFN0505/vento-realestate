import { describe, expect, it } from 'vitest'
import { type CreditNoteSnapshot, creditNoteSnapshot } from './credit-note-snapshot'

// A credit note's frozen snapshot (Finance slice 10 plan §5, §9): a person's TIN only as its last
// 4 (decisions 0041 and 0081).

const base: CreditNoteSnapshot = {
  version: 1,
  number: 'WHT-CN-0003',
  issuedOn: '2027-01-15',
  brand: {
    primary: '#0F3D3E',
    onPrimary: '#FFFFFF',
    accent: '#C8A24A',
    logoFileId: null,
    tagline: null,
    contact: null,
  },
  company: { name: 'Victoria Gardens Dev. Ltd', rcNumber: 'RC 1789234', tin: null },
  vendor: { name: 'Ade Okafor', kind: 'individual', tin: '••••4821' },
  bill: { number: 'BILL-0003', invoiceNumber: 'ADE-001', purchaseOrders: [], description: 'Roof' },
  payment: { paidOn: '2026-12-20', settled: '2000000.00' },
  lines: [
    {
      category: 'building_construction',
      rate: '2.0000',
      doubled: false,
      base: '2000000.00',
      amount: '40000.00',
    },
  ],
  totalBase: '2000000.00',
  totalWht: '40000.00',
  period: { month: '2026-12', label: 'December 2026' },
  authority: {
    kind: 'state',
    state: 'Ogun',
    name: 'Ogun State Internal Revenue Service',
    label: 'Ogun State IRS',
  },
  remittedOn: '2027-01-15',
  reference: 'OGIRS-2027-001',
  preparedBy: 'Aisha Bello',
}

describe('a credit note’s snapshot', () => {
  it('holds a person’s TIN as its last 4, or No TIN', () => {
    expect(creditNoteSnapshot.safeParse(base).success).toBe(true)
    const none = { ...base, vendor: { ...base.vendor, tin: 'No TIN' } }
    expect(creditNoteSnapshot.safeParse(none).success).toBe(true)
  })

  it('refuses a person’s whole tax ID', () => {
    const whole = { ...base, vendor: { ...base.vendor, tin: '7391-0026-44821' } }
    expect(creditNoteSnapshot.safeParse(whole).success).toBe(false)
  })

  it('keeps a company’s TIN in full', () => {
    const company = {
      ...base,
      vendor: { name: 'BUA', kind: 'company' as const, tin: '20417765-0001' },
    }
    expect(creditNoteSnapshot.safeParse(company).success).toBe(true)
  })

  it('names its version and number', () => {
    expect(creditNoteSnapshot.safeParse({ ...base, version: 2 }).success).toBe(false)
    expect(creditNoteSnapshot.safeParse({ ...base, number: 'CN-1' }).success).toBe(false)
  })
})
