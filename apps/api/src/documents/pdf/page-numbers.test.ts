import { brandColours } from '@vento/shared'
import { createElement, type ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { PoSnapshot } from '@/modules/projects/po-snapshot'
import { DEFAULT_FORM_OPTIONS, snapshotOf } from '@/modules/sales/applications/form-options.service'
import {
  allocationLetterFixture,
  letterOfOfferFixture as letter,
  statementFixture,
} from '@/test/letter-snapshots'
import { renderAncestors, renderedPageTexts } from '@/test/pdf-text'
import {
  paletteOf,
  type SheetRowView,
  type SheetTableView,
  type SheetView,
} from '../price-sheet-view'
import { AllocationLetterDocument } from './allocation-letter'
import { ApplicationFormDocument } from './application-form'
import { LetterOfOfferDocument } from './letter-of-offer'
import { PoDocument } from './po-document'
import { CombinedSheetDocument, PriceSheetDocument } from './price-sheet'
import { StatementDocument } from './statement'

// react-pdf 4.9 drops a `render` text ("Page 1 of 2") when it, or any ancestor up to the Page,
// sets `lineHeight`. Line spacing belongs on body wrappers, never above the footer. The guard
// reads every document's page-number chain; the renders prove the numbers are really printed.
// (The receipt is one page with no page number.)

const colours = brandColours(null, null)

const po: PoSnapshot = {
  version: 1,
  reference: 'PO-0001',
  poDate: '2026-12-01',
  deliverBy: '2026-12-15',
  company: {
    name: 'Victoria Gardens Dev. Ltd',
    rcNumber: 'RC 1652310',
    tin: null,
    organizationName: 'Adeyemi Homes',
  },
  vendor: { name: 'BUA Cement', address: null, rcNumber: null, tin: null },
  deliverTo: {
    project: 'Victoria Gardens',
    area: null,
    siteContactName: null,
    siteContactPhone: null,
  },
  paymentTerms: null,
  // Enough lines to run onto a second page.
  lines: Array.from({ length: 60 }, (_, i) => ({
    position: i + 1,
    description: `Cement 50kg, batch ${i + 1}`,
    unit: 'bag',
    quantity: '10',
    rate: '5000.00',
    amount: '50000.00',
  })),
  subtotal: '3000000.00',
  vat: null,
  total: '3000000.00',
  currency: 'NGN',
  requestedBy: [],
  issuedBy: 'Kunle Bello',
  approvedBy: [],
  approvedAt: '2026-12-01T09:00:00.000Z',
}

const row = (i: number): SheetRowView => ({
  name: `Type ${i + 1}`,
  price: '₦85,000,000.00',
  finish: 'Carcass',
  left: '3',
  soldOut: false,
  plans: 'Outright, 12 months',
})

// Thirty types split the table over two pages.
const table: SheetTableView = {
  name: 'Victoria Gardens Phase 2',
  location: 'Lekki',
  rows: Array.from({ length: 30 }, (_, i) => row(i)),
}

const common = {
  palette: paletteOf(colours),
  organizationName: 'Adeyemi Homes',
  tagline: null,
  asAt: '8 Dec 2026, 14:05',
  asAtLine: 'Prices as at 8 Dec 2026',
  asAtDay: '8 Dec 2026',
  validity: 'Prices can change.',
  contact: [{ label: 'Call', value: '+234 801 234 5678', href: null }],
  footer: 'Victoria Gardens Dev. Ltd · RC 1652310',
  companyName: 'Victoria Gardens Dev. Ltd',
}

const sheet: SheetView = {
  ...common,
  state: 'ready',
  projectName: table.name,
  location: 'Lekki',
  title: 'Victoria Gardens Phase 2 · Available units and prices',
  table,
  emptyMessage: null,
  ogDescription: '',
}

const documents = {
  'letter of offer': createElement(LetterOfOfferDocument, {
    snapshot: letter,
    logo: null,
    isVoid: false,
  }),
  'void letter of offer': createElement(LetterOfOfferDocument, {
    snapshot: letter,
    logo: null,
    isVoid: true,
  }),
  'allocation letter': createElement(AllocationLetterDocument, {
    snapshot: allocationLetterFixture,
    logo: null,
    isVoid: false,
  }),
  // Long terms run the allocation letter onto a second page: the footer follows it there.
  'long allocation letter': createElement(AllocationLetterDocument, {
    snapshot: {
      ...allocationLetterFixture,
      terms: {
        body: Array.from({ length: 40 }, (_, i) => `Clause ${i + 1}. ${'Terms. '.repeat(30)}`).join(
          '\n\n',
        ),
        isPlaceholder: false,
      },
    },
    logo: null,
    isVoid: true,
  }),
  'price sheet': createElement(PriceSheetDocument, { view: sheet, logo: null }),
  'combined price sheet': createElement(CombinedSheetDocument, {
    view: { ...common, title: 'Available units', tables: [table, { ...table, name: 'Parkview' }] },
    logo: null,
  }),
  'purchase order': createElement(PoDocument, { snapshot: po }),
  // Sixty schedule rows run the statement of account onto later pages.
  'statement of account': createElement(StatementDocument, {
    snapshot: statementFixture(60),
    logo: null,
  }),
  'application form': createElement(ApplicationFormDocument, {
    company: { name: 'Victoria Gardens Dev. Ltd', rcNumber: 'RC 1652310' },
    colours,
    contact: { address: null, phone: null, email: null },
    logo: null,
    projectName: null,
    form: snapshotOf(DEFAULT_FORM_OPTIONS),
  }),
} satisfies Record<string, ReactElement>

describe('page numbers on every PDF', () => {
  it.each(Object.entries(documents))('the %s has no lineHeight above its page number', (_, doc) => {
    const numbers = renderAncestors(doc)
    expect(numbers.length).toBeGreaterThan(0)
    for (const n of numbers) {
      expect(
        n.styles.filter((s) => 'lineHeight' in s),
        n.text,
      ).toEqual([])
    }
  })

  it('reads the running header, a `render` View, as well as the page numbers', () => {
    const texts = renderAncestors(documents['price sheet']).map((n) => n.text)
    expect(texts).toEqual([sheet.title, 'as at 8 Dec 2026', 'Page 2 of 2'])
  })
})

describe('page numbers printed', { timeout: 60_000 }, () => {
  it.each([
    ['letter of offer', 'LO-0001 v1 · '],
    ['void letter of offer', 'LO-0001 v1 · '],
    ['long allocation letter', 'AL-0001 v1 · '],
    ['price sheet', ''],
    ['purchase order', 'PO-0001 · '],
    ['statement of account', 'SUB-0098 · statement as at 15 Dec 2026 · '],
    ['combined price sheet', ''],
    ['application form', ''],
  ] satisfies [keyof typeof documents, string][])(
    'the %s prints its page number on every page',
    async (name, prefix) => {
      const pages = await renderedPageTexts(documents[name])
      expect(pages.length).toBeGreaterThanOrEqual(2)
      pages.forEach((text, i) => {
        expect(text).toContain(`${prefix}Page ${i + 1} of ${pages.length}`)
      })
    },
  )

  // The running header is a `render` View: it inherited the Page's lineHeight too.
  it('the price sheet repeats its title and date at the top of every later page', async () => {
    const pages = await renderedPageTexts(documents['price sheet'])
    for (const text of pages.slice(1)) {
      expect(text).toContain(`${sheet.title}\nas at 8 Dec 2026`)
    }
  })
})

// The letter parts (letter-parts.tsx) are shared by every letter kind: the footer sits beside
// the body on each page, so the letter and its annex both carry it, and VOID marks both.
describe('letter of offer footers', { timeout: 60_000 }, () => {
  it('prints the contact line and "LO-0001 v1 · Page n of 2" on both pages', async () => {
    const pages = await renderedPageTexts(documents['letter of offer'])
    expect(pages).toHaveLength(2)
    expect(pages[0]).toContain('Letter of offer')
    expect(pages[1]).toContain('Annex: payment schedule')
    pages.forEach((text, i) => {
      expect(text).toContain('+234 801 234 5678')
      expect(text).toContain(`LO-0001 v1 · Page ${i + 1} of 2`)
    })
  })

  it('prints the version in the footer of a reissued letter', async () => {
    const pages = await renderedPageTexts(
      createElement(LetterOfOfferDocument, {
        snapshot: { ...letter, letterVersion: 2 },
        logo: null,
        isVoid: false,
      }),
    )
    expect(pages.map((t) => t.includes('LO-0001 v2 · Page'))).toEqual([true, true])
  })

  it('marks both pages of a void letter VOID, and a live one neither', async () => {
    const live = await renderedPageTexts(documents['letter of offer'])
    const dead = await renderedPageTexts(documents['void letter of offer'])
    expect(live.map((t) => t.includes('VOID'))).toEqual([false, false])
    expect(dead.map((t) => t.includes('VOID'))).toEqual([true, true])
  })
})

describe('allocation letter footer', { timeout: 60_000 }, () => {
  it('prints the contact line and "AL-0001 v1 · Page 1 of 1" on its one page', async () => {
    const pages = await renderedPageTexts(documents['allocation letter'])
    expect(pages).toHaveLength(1)
    expect(pages[0]).toContain('Letter of allocation')
    expect(pages[0]).toContain('+234 801 234 5678')
    expect(pages[0]).toContain('AL-0001 v1 · Page 1 of 1')
  })
})
