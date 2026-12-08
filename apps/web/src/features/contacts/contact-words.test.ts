import { describe, expect, it } from 'vitest'
import {
  buyerSinceText,
  phoneText,
  placeText,
  roleChips,
  rolesLine,
  telHref,
  whatsappHref,
} from './contact-words'

describe('contact words', () => {
  it('offers a chip for each role the viewer may see, after All', () => {
    expect(roleChips(['buyer']).map((c) => c.label)).toEqual(['All', 'Buyers'])
    expect(roleChips(['buyer', 'vendor', 'contractor']).map((c) => c.value)).toEqual([
      'all',
      'buyer',
      'vendor',
      'contractor',
    ])
  })

  it('names roles in words', () => {
    expect(rolesLine(['buyer', 'contractor'])).toBe('Buyer · Contractor')
  })

  it('shows every Nigerian number one way, and an unknown national one as typed', () => {
    expect(phoneText('+447911123456')).toBe('+44 7911 123 456')
    expect(phoneText('0803 000 4101')).toBe('+234 803 000 4101')
    expect(phoneText('+23412704455')).toBe('+234 1 270 4455')
    expect(phoneText('020 7946 0000')).toBe('020 7946 0000')
    expect(phoneText(null)).toBeNull()
  })

  it('links WhatsApp and calls in international form', () => {
    expect(whatsappHref('+447911123456')).toBe('https://wa.me/447911123456')
    expect(whatsappHref('0803 000 4101')).toBe('https://wa.me/2348030004101')
    expect(whatsappHref('123')).toBeNull()
    expect(telHref('+44 7911 123 456')).toBe('tel:+447911123456')
  })

  it('says where someone lives with what we know', () => {
    expect(placeText('GB', 'Manchester')).toBe('Manchester, United Kingdom')
    expect(placeText('NG', null)).toBe('Nigeria')
    expect(placeText(null, null)).toBeNull()
  })

  it('dates the buyer role', () => {
    expect(buyerSinceText('2026-10-12T09:00:00Z')).toBe('Buyer since 12 Oct 2026')
  })
})
