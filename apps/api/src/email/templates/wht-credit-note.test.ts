import type { CreditNoteSnapshot } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { whtCreditNoteEmail } from './wht-credit-note'

// WHT credit notes to a vendor (Finance slice 10 plan §5): the developer's branding and name, the
// month and the authority, each note with its tax, no Vento mark and never a TIN.

const note = (number: string, wht: string): CreditNoteSnapshot => ({
  version: 1,
  number,
  issuedOn: '2027-01-15',
  brand: {
    primary: '#0F3D3E',
    onPrimary: '#FFFFFF',
    accent: '#C8A24A',
    logoFileId: null,
    tagline: null,
    contact: { phone: null, email: 'finance@vgdev.ng', address: null, website: null },
  },
  company: { name: 'Victoria Gardens Dev. Ltd', rcNumber: null, tin: null },
  vendor: { name: 'Ade <Okafor>', kind: 'individual', tin: '••••4821' },
  bill: { number: 'BILL-0003', invoiceNumber: 'ADE-001', purchaseOrders: [], description: 'Roof' },
  payment: { paidOn: '2026-12-20', settled: '2000000.00' },
  lines: [
    { category: 'building_construction', rate: '2.0000', doubled: false, base: wht, amount: wht },
  ],
  totalBase: wht,
  totalWht: wht,
  period: { month: '2026-12', label: 'December 2026' },
  authority: {
    kind: 'state',
    state: 'Ogun',
    name: 'Ogun State Internal Revenue Service',
    label: 'Ogun State IRS',
  },
  remittedOn: '2027-01-15',
  reference: 'OGIRS-2027-0091',
  preparedBy: 'Aisha Bello',
})

describe('WHT credit note email', () => {
  it('names one note in the singular, with its tax and the authority', () => {
    const e = whtCreditNoteEmail([note('WHT-CN-0003', '40000.00')])
    expect(e.subject).toBe(
      'Withholding tax credit note from Victoria Gardens Dev. Ltd · December 2026',
    )
    expect(e.text).toContain('paid it to the Ogun State Internal Revenue Service')
    expect(e.text).toContain('WHT-CN-0003: ₦40,000.00')
    expect(e.text).toContain(
      "Keep it with your tax records. The official credit is in the Ogun State IRS's records under your TIN.",
    )
    expect(e.text).toContain('reply to this email')
  })

  it('lists several notes, escapes names and carries no Vento mark or TIN', () => {
    const e = whtCreditNoteEmail([note('WHT-CN-0003', '40000.00'), note('WHT-CN-0004', '10.00')])
    expect(e.subject).toContain('credit notes from')
    expect(e.text).toContain('WHT-CN-0004: ₦10.00')
    expect(e.html).toContain('Ade &lt;Okafor&gt;')
    expect(e.html).not.toContain('<Okafor>')
    for (const body of [e.html, e.text]) {
      expect(body).not.toMatch(/Vento|4821/)
    }
  })

  it('needs a note', () => {
    expect(() => whtCreditNoteEmail([])).toThrow()
  })
})
