import { describe, expect, it } from 'vitest'
import { companyTinLast4, normaliseTaxId, taxIdMaskText, taxIdProblem } from './vendor-tax'

const NIN = '70123453921'
const TAX_ID = '2041776500417'

describe('vendor tax IDs (decision 0081)', () => {
  it('takes an 11-digit NIN and a 13-digit Tax ID, spaces and dashes aside', () => {
    expect(taxIdProblem('nin', NIN)).toBeNull()
    expect(taxIdProblem('nin', '701 2345 3921')).toBeNull()
    expect(taxIdProblem('tax_id', TAX_ID)).toBeNull()
    expect(normaliseTaxId('2041-7765-00417')).toBe(TAX_ID)
  })

  it('refuses the wrong length with words that never repeat the number', () => {
    const short = taxIdProblem('nin', '701234539')
    expect(short).toBe('A NIN has 11 digits. This one has 9.')
    const long = taxIdProblem('tax_id', '204177650041')
    expect(long).toBe('A Tax ID has 13 digits. This one has 12.')
    for (const words of [short, long]) {
      expect(words).not.toMatch(/\d{4,}/)
    }
  })

  it('refuses letters and an empty number without echoing them', () => {
    expect(taxIdProblem('nin', '7012345392A')).toBe('A NIN has digits only.')
    expect(taxIdProblem('tax_id', '  ')).toBe('Enter the Tax ID.')
  })

  it('shows only the form and the last 4', () => {
    expect(taxIdMaskText('nin', '3921')).toBe('NIN ••••3921')
    expect(taxIdMaskText('tax_id', '0417')).toBe('Tax ID ••••0417')
    expect(taxIdMaskText('company_tin', companyTinLast4('20417765-0001'))).toBe('TIN ••••0001')
  })
})
