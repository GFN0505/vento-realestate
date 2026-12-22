import type { PriceSheetContact } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { contactOf, safeHref } from './price-sheet-view'

// The page and the PDF share this one allow-list, so an odd website is text in both, never a link.

const none: PriceSheetContact = {
  phone: null,
  email: null,
  address: null,
  website: null,
  whatsapp: null,
  instagram: null,
  facebook: null,
  xHandle: null,
  tiktok: null,
}

describe('safeHref', () => {
  it('keeps https, tel and mailto only', () => {
    expect(safeHref('https://example.ng')).toBe('https://example.ng')
    expect(safeHref('tel:+2348030000000')).toBe('tel:+2348030000000')
    expect(safeHref('mailto:sales@example.ng')).toBe('mailto:sales@example.ng')
    for (const bad of [
      'javascript:alert(1)',
      'http://example.ng',
      'data:text/html,x',
      'https://a"b',
    ]) {
      expect(safeHref(bad)).toBeNull()
    }
    expect(safeHref(null)).toBeNull()
  })

  it('shows a website that is not https as text with no link', () => {
    const items = contactOf({ ...none, website: 'javascript:alert(1)' })
    expect(items).toEqual([{ label: null, value: 'javascript:alert(1)', href: null }])
    expect(contactOf({ ...none, website: 'http://example.ng' })[0]?.href).toBeNull()
    expect(contactOf({ ...none, website: 'https://example.ng/' })[0]?.href).toBe(
      'https://example.ng/',
    )
  })
})
