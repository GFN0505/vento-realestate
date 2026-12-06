import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Font, renderToBuffer } from '@react-pdf/renderer'
import type { ReactElement } from 'react'

// Server-side PDFs (decision 0037): @react-pdf/renderer, API only. Inter Regular and SemiBold
// (SIL OFL, `../fonts`) are embedded, so a document reads the same everywhere, ₦ included. The
// build copies the fonts beside the bundle (tsdown.config.ts), so both layouts are tried.

export const DOCUMENT_FONT = 'Inter'

function fontDir(): string {
  const candidates = [new URL('../fonts/', import.meta.url), new URL('./fonts/', import.meta.url)]
  for (const url of candidates) {
    const dir = fileURLToPath(url)
    if (existsSync(`${dir}Inter-Regular.ttf`)) return dir
  }
  throw new Error('The PDF fonts are missing: expected src/documents/fonts beside the code')
}

let registered = false

/** Registers the fonts once per process (react-pdf keeps them in a module-level registry). */
function registerFonts(): void {
  if (registered) return
  const dir = fontDir()
  Font.register({
    family: DOCUMENT_FONT,
    fonts: [
      { src: `${dir}Inter-Regular.ttf`, fontWeight: 400 },
      { src: `${dir}Inter-SemiBold.ttf`, fontWeight: 600 },
    ],
  })
  // Words break at spaces only: a PO number or an amount never splits with a hyphen.
  Font.registerHyphenationCallback((word) => [word])
  registered = true
}

/** Renders a document element to PDF bytes. */
export async function renderPdf(document: ReactElement): Promise<Uint8Array> {
  registerFonts()
  // react-pdf types its argument as its own Document element; ours always is one.
  const buffer = await renderToBuffer(document as Parameters<typeof renderToBuffer>[0])
  return new Uint8Array(buffer)
}
