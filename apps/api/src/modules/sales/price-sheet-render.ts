import {
  type BrandColours,
  type CombinedSheetModel,
  lagosTodayIso,
  PRICE_SHEET_WORDS,
  type PriceSheetModel,
} from '@vento/shared'
import { createElement } from 'react'
import type { DbOrTx } from '@/db/client'
import { type LogoImage, loadLogo } from '@/documents/pdf/brand'
import {
  CombinedSheetDocument,
  PriceSheetDocument,
  type SheetPdfLogo,
} from '@/documents/pdf/price-sheet'
import { renderPdf } from '@/documents/pdf/render'
import { combinedView, sheetView } from '@/documents/price-sheet-view'
import { conflict, tooManyRequests } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { createSemaphore, type Semaphore } from '@/lib/semaphore'
import { renderSheetPage, type SheetLogo } from '@/public/price-sheet-html'
import type { Storage } from '@/storage'

// Model → view → renderer for every price sheet output (plan §2): the staff preview and PDF, the
// combined PDF, the public page and its PDF all come through here, so they draw the same words.

type Brand = { colours: BrandColours; tagline: string | null; logoFileId: string | null }

export function pdfLogo(logo: LogoImage | null): SheetPdfLogo | null {
  if (!logo) return null
  return {
    data: logo.bytes,
    format: logo.kind === 'png' ? 'png' : 'jpg',
    width: logo.width,
    height: logo.height,
  }
}

/** The logo inline, for the staff preview's sandboxed iframe (it can't fetch). */
export function dataUriLogo(logo: LogoImage | null): SheetLogo | null {
  if (!logo) return null
  return {
    src: `data:${logo.contentType};base64,${logo.bytes.toString('base64')}`,
    width: logo.width,
    height: logo.height,
  }
}

/**
 * Every price sheet PDF on this instance, staff or public, draws under one cap of 2 at once: a
 * render is CPU-bound and blocks the event loop, so a third is refused rather than queued.
 */
export const PDF_RENDER_SLOTS: Semaphore = createSemaphore(2)

/**
 * A failed render is a CONFLICT the person can retry: never a 500, never the model logged. No
 * free slot is TOO_MANY_REQUESTS (the public route answers its own 429 page). The blank
 * application form draws under the same slots (Sales slice 4 plan §9).
 */
export async function renderUnderSlots(
  organizationId: string,
  draw: () => Promise<Uint8Array>,
  slots: Semaphore,
): Promise<Uint8Array> {
  const release = slots.tryAcquire()
  if (!release) throw tooManyRequests(PRICE_SHEET_WORDS.tooMany, 60)
  try {
    return await draw()
  } catch (error) {
    logger.error('sales PDF render failed', {
      organizationId,
      error: error instanceof Error ? error.name : 'unknown',
    })
    throw conflict('pdf_failed', "We couldn't make the PDF. Try again.")
  } finally {
    release()
  }
}

export async function loadBrandLogo(
  db: DbOrTx,
  storage: Storage,
  organizationId: string,
  brand: Brand,
): Promise<LogoImage | null> {
  return loadLogo(db, storage, organizationId, brand.logoFileId)
}

export function sheetPdf(
  organizationId: string,
  model: PriceSheetModel,
  brand: Brand,
  logo: LogoImage | null,
  slots: Semaphore = PDF_RENDER_SLOTS,
): Promise<Uint8Array> {
  const view = sheetView(model, brand)
  return renderUnderSlots(
    organizationId,
    () => renderPdf(createElement(PriceSheetDocument, { view, logo: pdfLogo(logo) })),
    slots,
  )
}

export function combinedPdf(
  organizationId: string,
  model: CombinedSheetModel,
  brand: Brand,
  logo: LogoImage | null,
): Promise<Uint8Array> {
  const view = combinedView(model, brand)
  return renderUnderSlots(
    organizationId,
    () => renderPdf(createElement(CombinedSheetDocument, { view, logo: pdfLogo(logo) })),
    PDF_RENDER_SLOTS,
  )
}

export function sheetHtml(
  model: PriceSheetModel,
  brand: Brand,
  options: { nonce: string; logo: SheetLogo | null; pdfHref: string | null },
): string {
  return renderSheetPage(sheetView(model, brand), options)
}

/**
 * "Victoria Gardens Phase 2 price sheet 2026-12-08.pdf": the Lagos day of the as-at (an evening
 * sheet in Lagos is already the next day in UTC). Letters kept, any script: the download header
 * gives an ASCII fallback beside the UTF-8 name (`contentDisposition`).
 */
export function sheetFilename(title: string, asAt: string): string {
  const day = lagosTodayIso(new Date(asAt))
  return `${title} ${day}.pdf`.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ')
}
