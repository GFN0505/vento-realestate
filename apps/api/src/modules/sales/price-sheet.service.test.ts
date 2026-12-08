import { and, eq } from 'drizzle-orm'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, brandings, units } from '@/db/schema'
import { CombinedSheetDocument, PriceSheetDocument } from '@/documents/pdf/price-sheet'
import { combinedView, sheetView } from '@/documents/price-sheet-view'
import { withRollback } from '@/test/db'
import { createOrganization, createProject, createReadyFile } from '@/test/factories'
import { pdfText } from '@/test/pdf-text'
import {
  combinedSheetPdf,
  getCombinedSheet,
  getPriceSheet,
  priceSheetPdf,
  priceSheetPreview,
} from './price-sheet.service'
import {
  NEVER_PUBLIC,
  type PriceSheetWorld,
  priceSheetWorld,
  VENTO_MARK,
} from './price-sheet.test-world'
import { loadCombinedSheet, loadPriceSheet } from './price-sheet-model'
import { PDF_RENDER_SLOTS, sheetHtml } from './price-sheet-render'

// The price sheet's data and outputs (plan §11, design §8, decisions 0044 and 0045): sellable
// units only, by type, with no unit numbers, sizes or blocks and no Vento mark in any buyer's
// output, branded or not.

async function outputs(tx: DbOrTx, w: PriceSheetWorld) {
  const facts = await loadPriceSheet(tx, w.org.id, w.vg.id, new Date())
  if (!facts) throw new Error('no sheet')
  const view = sheetView(facts.model, facts.brand)
  const combined = await loadCombinedSheet(
    tx,
    w.org.id,
    { id: w.victoria.id, name: w.victoria.name, rcNumber: null, organizationName: w.org.name },
    [{ id: w.vg.id, name: w.vg.name }],
    new Date(),
  )
  return {
    facts,
    model: JSON.stringify(facts.model) + JSON.stringify(combined.model),
    html: sheetHtml(facts.model, facts.brand, { nonce: 'n', logo: null, pdfHref: '/p/x/pdf' }),
    pdf:
      pdfText(createElement(PriceSheetDocument, { view, logo: null })) +
      pdfText(
        createElement(CombinedSheetDocument, {
          view: combinedView(combined.model, combined.brand),
          logo: null,
        }),
      ),
  }
}

/** Timestamps are random digits for this search: "…41.220Z" is not a 220 m² size. */
const withoutTimes = (text: string) =>
  text.replace(/\d{4}-\d{2}-\d{2}T[0-9:.]+Z/g, '<time>').replace(/\d{1,2}:\d{2}/g, '<hh:mm>')

async function brand(tx: DbOrTx, w: PriceSheetWorld) {
  const logo = await createReadyFile(tx, w.org, {
    uploadedBy: w.org.owner,
    purpose: 'brand_logo',
    attached: true,
  })
  await tx.insert(brandings).values({
    organizationId: w.org.id,
    entityId: null,
    logoFileId: logo.id,
    primaryColour: '#14532D',
    tagline: 'Homes built to last',
    phone: '+2348012345678',
    whatsapp: '+2348012345678',
    instagram: 'ventohomes',
    website: 'https://ventohomes.ng',
    updatedByUserId: w.org.owner.id,
  })
}

describe('price sheet model', () => {
  it('lists sellable units by type: ranges, finish, counts, sold units out', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const { facts } = await outputs(tx, w)
      expect(facts.model.state).toBe('ready')
      expect(facts.model.card.available).toBe(5)
      expect(facts.total).toBe(6)
      expect(facts.model.card.types).toEqual([
        {
          name: '3-bed terrace',
          finishState: 'semi_finished',
          minPrice: '85000000.00',
          maxPrice: '90000000.00',
          available: 3,
        },
        {
          name: '4-bed terrace',
          finishState: 'finished',
          minPrice: '98000000.00',
          maxPrice: '98000000.00',
          available: 2,
        },
      ])
    }))

  it('says "Sold out" for a type with nothing left, and none_available when every unit is gone', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      await tx.update(units).set({ status: 'subscribed' }).where(eq(units.unitTypeId, w.t4.id))
      const before = await outputs(tx, w)
      expect(before.facts.model.card.types[1]).toMatchObject({
        name: '4-bed terrace',
        available: 0,
      })
      expect(before.html).toContain('Sold out')
      await tx.update(units).set({ status: 'subscribed' }).where(eq(units.projectId, w.vg.id))
      const after = await loadPriceSheet(tx, w.org.id, w.vg.id, new Date())
      expect(after?.model.state).toBe('none_available')
    }))

  for (const branded of [false, true]) {
    it(`carries no unit number, size, block or Vento mark (branding ${branded ? 'set' : 'unset'})`, () =>
      withRollback(async (tx) => {
        const w = await priceSheetWorld(tx)
        if (branded) await brand(tx, w)
        const out = await outputs(tx, w)
        for (const text of [out.model, out.html, out.pdf].map(withoutTimes)) {
          for (const word of [...NEVER_PUBLIC, ...VENTO_MARK]) expect(text).not.toContain(word)
        }
        // The page title and the PDF's creator are the developer's.
        expect(out.html).toContain(`<title>Victoria Gardens Phase 2 · ${w.org.name}</title>`)
        expect(out.pdf).toContain('Victoria Gardens Dev. Ltd')
        expect(out.pdf).toContain('₦85,000,000')
      }))
  }

  it('is no_list with no current list, and the PDF is refused', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const ctx = await w.ctxOf(w.grace.user)
      const view = await getPriceSheet(ctx, w.pv.id)
      expect(view).toMatchObject({ state: 'no_list', available: 0, total: 2, list: null })
      await expect(priceSheetPdf(ctx, w.pv.id)).rejects.toMatchObject({
        data: { reason: 'no_current_list' },
      })
    }))
})

describe('price sheet service', () => {
  it('makes the PDF and audits it, with no prices or numbers in the event', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const file = await priceSheetPdf(await w.ctxOf(w.grace.user), w.vg.id)
      expect(file.type).toBe('application/pdf')
      expect(file.name).toMatch(/^Victoria Gardens Phase 2 price sheet \d{4}-\d{2}-\d{2}\.pdf$/)
      const bytes = new Uint8Array(await file.arrayBuffer())
      expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.price_sheet.issued'),
          ),
        )
      expect(event?.metadata).toMatchObject({ units: 5, combined: false })
      expect(JSON.stringify(event)).not.toMatch(/85000000|A-0/)
    }))

  it('shares the render cap with the public route: a third render at once is refused', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const held = [PDF_RENDER_SLOTS.tryAcquire(), PDF_RENDER_SLOTS.tryAcquire()]
      try {
        await expect(priceSheetPdf(await w.ctxOf(w.grace.user), w.vg.id)).rejects.toMatchObject({
          code: 'TOO_MANY_REQUESTS',
        })
      } finally {
        for (const release of held) release?.()
      }
    }))

  it('previews the page the buyer sees, without a download link', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const { html } = await priceSheetPreview(await w.ctxOf(w.grace.user), w.vg.id)
      expect(html).toContain('3-bed terrace')
      expect(html).not.toContain('Download PDF')
    }))

  it('panel: counts, the list, and the actions by permission', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const grace = await getPriceSheet(await w.ctxOf(w.grace.user), w.vg.id)
      expect(grace).toMatchObject({
        state: 'ready',
        available: 5,
        total: 6,
        list: { name: 'Phase 2 prices' },
        link: null,
        can: { share: true, manageLink: true, editBranding: false },
      })
      const viewer = await getPriceSheet(await w.ctxOf(w.viewer.user), w.vg.id)
      expect(viewer.can).toEqual({ share: false, manageLink: false, editBranding: false })
      const owner = await getPriceSheet(await w.ctxOf(w.org.owner), w.vg.id)
      expect(owner.can.editBranding).toBe(true)
    }))

  it("another organization's project, or one outside a person's projects, is NOT_FOUND", () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const other = await createOrganization(tx, { name: 'Lekki Partners Ltd' })
      const ctx = await w.ctxOf(w.grace.user)
      const otherCtx = { ...ctx, organizationId: other.id }
      await expect(getPriceSheet(otherCtx, w.vg.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(priceSheetPdf(otherCtx, w.vg.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      // Funmi is limited to Parkview's company.
      const funmi = await w.ctxOf(w.funmi.user)
      await expect(getPriceSheet(funmi, w.vg.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        getCombinedSheet(funmi, { entityId: w.victoria.id, projectIds: 'all' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('combined sheet', () => {
  it('names what is on it and what is left out, and why', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const ctx = await w.ctxOf(w.grace.user)
      const pv = await getCombinedSheet(ctx, { entityId: w.parkview.id, projectIds: 'all' })
      expect(pv.projects).toEqual([])
      expect(pv.leftOut).toEqual([
        { id: w.pv.id, name: 'Parkview Residences', reason: 'no_current_list' },
      ])
      await expect(
        combinedSheetPdf(ctx, { entityId: w.parkview.id, projectIds: 'all' }),
      ).rejects.toMatchObject({ data: { reason: 'no_current_list' } })
      await tx.update(units).set({ status: 'subscribed' }).where(eq(units.projectId, w.vg.id))
      const vg = await getCombinedSheet(ctx, { entityId: w.victoria.id, projectIds: 'all' })
      expect(vg.leftOut).toEqual([
        { id: w.vg.id, name: 'Victoria Gardens Phase 2', reason: 'none_available' },
      ])
    }))

  it('with one project left it is that project’s own sheet', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const file = await combinedSheetPdf(await w.ctxOf(w.grace.user), {
        entityId: w.victoria.id,
        projectIds: [w.vg.id],
      })
      expect(file.name).toMatch(/^Victoria Gardens Phase 2 price sheet/)
    }))

  it('refuses "all" past 50 projects, saying how many to choose', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      for (let i = 0; i < 50; i += 1) {
        await createProject(tx, w.org, { entityId: w.victoria.id, name: `Phase ${i + 10}` })
      }
      await expect(
        getCombinedSheet(await w.ctxOf(w.grace.user), {
          entityId: w.victoria.id,
          projectIds: 'all',
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'too_many_projects' },
        message: 'Victoria Gardens Dev. Ltd has 51 projects. Choose up to 50 for one sheet.',
      })
    }))

  it('refuses a chosen project of another company as NOT_FOUND', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      await expect(
        getCombinedSheet(await w.ctxOf(w.grace.user), {
          entityId: w.victoria.id,
          projectIds: [w.vg.id, w.pv.id],
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})
