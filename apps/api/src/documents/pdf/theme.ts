import { StyleSheet } from '@react-pdf/renderer'
import { DOCUMENT_FONT } from './render'

// The legal-document look (DESIGN-NOTES *Legal documents*, board DocPO): A4, the developer's
// letterhead, a key-facts block, a lines table, numbered clauses and signature blocks. Print
// colours only; documents have no dark mode.

export const INK = '#15172B'
export const MUTED = '#5E6387'
export const RULE = '#E3E5F3'
export const NAVY = '#121A3F'
/** A cancelled document's mark and box (a WHT credit note whose remittance was reversed). */
export const DANGER = '#BE123C'

/**
 * The body's line spacing: 1.4 × the 9.5 pt body size, in points. Never on a Page or any ancestor
 * of a page number: react-pdf 4.9 resolves an inherited lineHeight a second time when it draws a
 * `render` text, so "Page x of y" gets a line thousands of points tall and lands off the page. In
 * points, not a bare 1.4, because a bare number is multiplied by the font size of the element it
 * sits on (18 by default on a View), where the Page's 1.4 gave every text 13.3 pt.
 */
export const BODY_LINE = '13.3pt'

export const styles = StyleSheet.create({
  page: {
    fontFamily: DOCUMENT_FONT,
    fontSize: 9.5,
    color: INK,
    paddingTop: 40,
    paddingBottom: 56,
    paddingHorizontal: 44,
  },
  /** Wraps the body (never the footer): see BODY_LINE. */
  body: { lineHeight: BODY_LINE },
  muted: { color: MUTED },
  strong: { fontWeight: 600 },
  row: { flexDirection: 'row' },
  footer: {
    position: 'absolute',
    bottom: 24,
    left: 44,
    right: 44,
    flexDirection: 'row',
    justifyContent: 'space-between',
    color: MUTED,
    fontSize: 8,
    borderTopWidth: 1,
    borderTopColor: RULE,
    paddingTop: 6,
  },
})
