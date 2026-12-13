import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { PriceSheetDocument } from '@/documents/pdf/price-sheet'
import { sheetView } from '@/documents/price-sheet-view'
import { withRollback } from '@/test/db'
import { createPriceList, createUnits, createUnitType } from '@/test/factories'
import { pdfText } from '@/test/pdf-text'
import { loadPriceSheet, publicReader } from './price-sheet-model'
import { sheetPdf } from './price-sheet-render'
import { salesWorld, TODAY } from './sales.test-world'

// A sheet longer than a page (design §8.3): the table splits between rows, and every page carries
// the footer with the company and "Page n of N".

const TYPES = 30
const LAND_OFF = publicReader(false)

/** Page objects in the file (`/Type /Page`, not the `/Pages` tree). */
const pageCount = (pdf: Uint8Array) =>
  (
    Buffer.from(pdf)
      .toString('latin1')
      .match(/\/Type\s*\/Page(?![s\w])/g) ?? []
  ).length

describe('a price sheet over more than one page', { timeout: 60_000 }, () => {
  it('splits the table and numbers every page with the company in the footer', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const types = []
      for (let i = 0; i < TYPES; i += 1) {
        const type = await createUnitType(tx, w.org, w.vg, { name: `Type ${i + 1}` })
        await createUnits(tx, w.org, w.vg, { type, numbers: [`T${i + 1}-01`] })
        types.push(type)
      }
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: types.map((t, i) => ({ typeId: t.id, price: `${50_000_000 + i * 1_000_000}.00` })),
      })
      const facts = await loadPriceSheet(tx, w.org.id, w.vg.id, new Date(), LAND_OFF)
      if (!facts) throw new Error('no sheet')
      const pdf = await sheetPdf(w.org.id, facts.model, facts.brand, null)
      expect(pageCount(pdf)).toBeGreaterThanOrEqual(2)
      const text = pdfText(
        createElement(PriceSheetDocument, {
          view: sheetView(facts.model, facts.brand),
          logo: null,
        }),
      )
      expect(text).toContain('Page 1 of 2')
      expect(text).toContain('Victoria Gardens Dev. Ltd')
      expect(text).toContain('Type 30')
    }))
})
