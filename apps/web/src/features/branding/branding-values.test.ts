import type { Brand } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { draftOf, fieldProblem, parseBranding, sameValues, valuesFrom } from './branding-values'

const brand: Brand = {
  logoFileId: null,
  primary: '#14532D',
  accent: null,
  phone: '+234 801 234 5678',
  email: 'sales@ventohomes.example',
  address: null,
  website: 'https://ventohomes.example',
  tagline: 'Homes built to last',
  whatsapp: '+2348012345678',
  instagram: 'ventohomes',
  facebook: null,
  xHandle: null,
  tiktok: null,
  version: 2,
}

describe('the Branding values', () => {
  it('starts from the default colour when nothing is saved', () => {
    expect(valuesFrom(null)).toMatchObject({ primary: '#1E2235', accent: '', website: '' })
  })

  it('shows a saved brand as people type it: no https, handles with @, WhatsApp grouped', () => {
    expect(valuesFrom(brand)).toMatchObject({
      website: 'ventohomes.example',
      instagram: '@ventohomes',
      whatsapp: '+234 801 234 5678',
    })
  })

  it('sends an empty accent as none', () => {
    expect(draftOf(valuesFrom(brand)).accent).toBeNull()
  })

  it('checks the whole form with the save schema and names each problem', () => {
    const parsed = parseBranding({ ...valuesFrom(brand), primary: 'green', email: 'sales@' })
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.problems.primary).toBe('Pick a colour, or type one like #14532D')
    expect(parsed.problems.email).toBe('Enter an email address, like sales@yourcompany.ng')
  })

  it('checks one field on blur, allowing an empty accent', () => {
    expect(fieldProblem('accent', '')).toBeNull()
    expect(fieldProblem('whatsapp', '0801 234 5678')).toBeNull()
    expect(fieldProblem('instagram', 'not a handle!')).toBe('Enter a handle, like @yourcompany')
  })

  it('sees spaces around a value as no change', () => {
    expect(
      sameValues(valuesFrom(brand), { ...valuesFrom(brand), tagline: ' Homes built to last ' }),
    ).toBe(true)
  })
})
