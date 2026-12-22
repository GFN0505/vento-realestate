import { describe, expect, it } from 'vitest'
import { loadLogo } from '@/documents/pdf/brand'
import { withRollback } from '@/test/db'
import { createPriceList, createUnits, createUnitType } from '@/test/factories'
import { loadPriceSheet, publicReader } from './price-sheet-model'
import { sheetHtml, sheetPdf } from './price-sheet-render'
import { salesWorld, TODAY } from './sales.test-world'

// Plan §5 "Performance": a 300-unit project's sheet within 800 ms and 400 KB. The sheet is by type,
// so it doesn't grow with units; this pins that, and the model's reads, at that size.

const UNITS = 300
const RENDER_MS = 800
const MAX_BYTES = 400 * 1024
/** No parcel is linked here: read as Land off, so every unit is on the sheet. */
const LAND_OFF = publicReader(false)

describe('price sheet at 300 units', { timeout: 60_000 }, () => {
  it('reads, draws the page and renders the PDF within budget', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const types = [
        await createUnitType(tx, w.org, w.vg, { name: '3-bed terrace' }),
        await createUnitType(tx, w.org, w.vg, { name: '4-bed terrace', bedrooms: 4 }),
        await createUnitType(tx, w.org, w.vg, { name: '2-bed flat', kind: 'flat', bedrooms: 2 }),
      ]
      for (const [i, type] of types.entries()) {
        await createUnits(tx, w.org, w.vg, {
          type,
          numbers: Array.from(
            { length: UNITS / 3 },
            (_, n) => `${'ABC'[i]}-${String(n + 1).padStart(3, '0')}`,
          ),
        })
      }
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: types.map((t, i) => ({ typeId: t.id, price: `${80_000_000 + i * 9_000_000}.00` })),
      })
      // Warm the fonts and the query plans, as a running server has them.
      const warm = await loadPriceSheet(tx, w.org.id, w.vg.id, new Date(), LAND_OFF)
      if (!warm) throw new Error('no sheet')
      await sheetPdf(w.org.id, warm.model, warm.brand, null)

      const started = performance.now()
      const facts = await loadPriceSheet(tx, w.org.id, w.vg.id, new Date(), LAND_OFF)
      if (!facts) throw new Error('no sheet')
      const { storage } = await w.ctxOf(w.grace.user)
      const logo = await loadLogo(tx, storage, w.org.id, facts.brand.logoFileId)
      const pdf = await sheetPdf(w.org.id, facts.model, facts.brand, logo)
      const html = sheetHtml(facts.model, facts.brand, {
        nonce: 'n',
        logo: null,
        pdfHref: '/p/x/pdf',
      })
      const ms = performance.now() - started

      expect(facts.model.card.available).toBe(UNITS)
      expect(ms).toBeLessThan(RENDER_MS)
      expect(pdf.byteLength).toBeLessThan(MAX_BYTES)
      expect(Buffer.byteLength(html)).toBeLessThan(100 * 1024)
    }))
})
