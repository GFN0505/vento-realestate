import { StyleSheet } from '@react-pdf/renderer'
import { DOCUMENT_FONT } from './render'

// The legal-document look (DESIGN-NOTES *Legal documents*, board DocPO): A4, the developer's
// letterhead, a key-facts block, a lines table, numbered clauses and signature blocks. Print
// colours only; documents have no dark mode.

export const INK = '#15172B'
export const MUTED = '#5E6387'
export const RULE = '#E3E5F3'
export const NAVY = '#121A3F'

export const styles = StyleSheet.create({
  page: {
    fontFamily: DOCUMENT_FONT,
    fontSize: 9.5,
    color: INK,
    paddingTop: 40,
    paddingBottom: 56,
    paddingHorizontal: 44,
    lineHeight: 1.4,
  },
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
