import type { CreditNoteSnapshot } from '@vento/shared'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { logger } from '@/lib/logger'
import { pdfBytesText } from '@/test/pdf-bytes'
import { pdfText } from '@/test/pdf-text'
import { renderPdf } from './render'
import { WhtCreditNoteDocument } from './wht-credit-note'

// The WHT credit note PDF (Finance slice 10 plan §5, board WHTCreditNote): issued to the vendor
// with their TIN as the snapshot froze it (a person's as ••••4821 only), the transaction, the
// gross amount before VAT, the rate per category (doubled without a TIN), the tax withheld, where
// and when it was paid, the reference and the period; in the developer's branding, no Vento mark.

const BUA: CreditNoteSnapshot = {
  version: 1,
  number: 'WHT-CN-0001',
  issuedOn: '2027-01-15',
  brand: {
    primary: '#0F3D3E',
    onPrimary: '#FFFFFF',
    accent: '#C8A24A',
    logoFileId: null,
    tagline: null,
    contact: { phone: '0803 000 4101', email: 'finance@vgdev.ng', address: null, website: null },
  },
  company: {
    name: 'Victoria Gardens Dev. Ltd',
    rcNumber: 'RC 1789234',
    tin: '22981154-0001',
    address: '12 Admiralty Way, Lekki Phase 1, Lagos',
  },
  vendor: { name: 'BUA Distributors Ltd', kind: 'company', tin: '10023455-0001' },
  bill: {
    number: 'BILL-0001',
    invoiceNumber: 'BUA-INV-55821',
    purchaseOrders: ['PO-0001'],
    description: 'Cement 42.5R',
  },
  payment: { paidOn: '2026-12-20', settled: '21070000.00' },
  lines: [
    {
      category: 'supply_goods',
      rate: '2.0000',
      doubled: false,
      base: '19600000.00',
      amount: '392000.00',
    },
  ],
  totalBase: '19600000.00',
  totalWht: '392000.00',
  period: { month: '2026-12', label: 'December 2026' },
  authority: { kind: 'nrs', state: null, name: 'Nigeria Revenue Service', label: 'NRS' },
  remittedOn: '2027-01-15',
  reference: 'NRS-WHT-2027-01-0048817',
  preparedBy: 'Aisha Bello',
}

const ADE: CreditNoteSnapshot = {
  ...BUA,
  number: 'WHT-CN-0003',
  vendor: { name: 'Ade Okafor', kind: 'individual', tin: '••••4821' },
  bill: { number: 'BILL-0003', invoiceNumber: 'ADE-001', purchaseOrders: [], description: 'Roof' },
  payment: { paidOn: '2026-12-20', settled: '2000000.00' },
  lines: [
    {
      category: 'building_construction',
      rate: '2.0000',
      doubled: false,
      base: '1500000.00',
      amount: '30000.00',
    },
    {
      category: 'professional_services',
      rate: '10.0000',
      doubled: true,
      base: '100000.00',
      amount: '10000.00',
    },
  ],
  totalBase: '1600000.00',
  totalWht: '40000.00',
  authority: {
    kind: 'state',
    state: 'Ogun',
    name: 'Ogun State Internal Revenue Service',
    label: 'Ogun State IRS',
  },
  reference: 'OGIRS-2027-001',
}

const doc = (s: CreditNoteSnapshot) =>
  createElement(WhtCreditNoteDocument, { snapshot: s, logo: null })

describe('WHT credit note PDF', () => {
  it('prints the board’s facts for a company', () => {
    const text = pdfText(doc(BUA))
    for (const words of [
      'Withholding tax credit note',
      'WHT-CN-0001',
      '15 Jan 2027',
      'Issued to',
      'BUA Distributors Ltd · TIN 10023455-0001',
      'Cement 42.5R, invoice BUA-INV-55821 · PO-0001 · BILL-0001',
      'Gross amount (before VAT)',
      '₦19,600,000.00',
      '2% · supply of goods',
      'Tax withheld',
      '₦392,000.00',
      'Nigeria Revenue Service · 15 Jan 2027',
      'Receipt reference',
      'NRS-WHT-2027-01-0048817',
      'December 2026',
      "This note records tax deducted from the payment above and remitted to the Nigeria Revenue Service. The official credit is in the authority's records under your TIN.",
      'RC 1789234 · TIN 22981154-0001 · 12 Admiralty Way, Lekki Phase 1, Lagos',
      'Prepared by Aisha Bello',
      'Victoria Gardens Dev. Ltd',
      'RC 1789234 · TIN 22981154-0001',
    ]) {
      expect(text, words).toContain(words)
    }
    expect(text).not.toMatch(/Vento/)
  })

  it('shows a person’s TIN as its last 4, and each category with its doubled rate', async () => {
    const text = pdfText(doc(ADE))
    expect(text).toContain('Ade Okafor · TIN ••••4821')
    expect(text).toContain('Rate · 2% · building construction')
    expect(text).toContain('Rate · 10% · professional services · no TIN, doubled')
    expect(text).toContain('₦10,000.00 on ₦100,000.00')
    expect(text).toContain('Receipt reference')
    expect(text).not.toContain('receipt / reference')
    const { text: drawn, metadata } = pdfBytesText(await renderPdf(doc(ADE)))
    expect(drawn).toContain('••••4821')
    expect(drawn).not.toMatch(/7391|0026-04821/)
    expect(metadata).toContain('WHT-CN-0003')
    expect(metadata).not.toMatch(/Vento/)
  })

  it('says No TIN for a vendor without one', () => {
    const none = { ...BUA, vendor: { ...BUA.vendor, tin: 'No TIN' } }
    expect(pdfText(doc(none))).toContain('BUA Distributors Ltd · No TIN')
  })

  it.skipIf(process.env.PERF !== '1')('renders in 30 ms or less once warm', async () => {
    for (let i = 0; i < 3; i++) await renderPdf(doc(BUA))
    const runs: number[] = []
    for (let i = 0; i < 10; i++) {
      const t = performance.now()
      await renderPdf(doc(BUA))
      runs.push(performance.now() - t)
    }
    runs.sort((a, b) => a - b)
    const median = runs[5] ?? Number.POSITIVE_INFINITY
    logger.info('credit note render', { medianMs: Number(median.toFixed(1)) })
    expect(median).toBeLessThanOrEqual(30)
  })
})
