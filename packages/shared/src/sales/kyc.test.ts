import { describe, expect, it } from 'vitest'
import {
  idExpired,
  type KycFacts,
  kycMissing,
  maskIdNumber,
  normaliseIdNumber,
  sourceOfFundsRequired,
  validateIdNumber,
} from './kyc'

describe('ID numbers', () => {
  it('describes a short NIN without echoing it', () => {
    const message = validateIdNumber('nin', '123456789')
    expect(message).toBe('NIN has 11 digits. This one has 9.')
    expect(message).not.toContain('123456789')
  })

  it('refuses letters in a NIN and strips spaces and dashes', () => {
    expect(validateIdNumber('nin', '1234567890A')).toBe('A NIN has only digits.')
    expect(validateIdNumber('nin', '000 1234-5678')).toBeNull()
    expect(normaliseIdNumber('b04 774-921')).toBe('B04774921')
  })

  it('bounds passports and licences', () => {
    expect(validateIdNumber('passport', 'A1234')).toMatch(/6 to 12/)
    expect(validateIdNumber('passport', 'B04774921')).toBeNull()
    expect(validateIdNumber('passport', 'A'.repeat(13))).toMatch(/6 to 12/)
    expect(validateIdNumber('drivers_licence', 'ABC12')).toBeNull()
    expect(validateIdNumber('drivers_licence', 'ABC1')).toMatch(/5 to 20/)
    expect(validateIdNumber('drivers_licence', '')).toBe('Enter the ID number.')
  })

  it('masks with five dots, whatever the length', () => {
    expect(maskIdNumber('3921')).toBe('•••••3921')
  })

  it('counts the expiry day itself as still valid', () => {
    expect(idExpired('2026-03-03', '2026-03-03')).toBe(false)
    expect(idExpired('2026-03-03', '2026-03-04')).toBe(true)
    expect(idExpired(null, '2026-03-04')).toBe(false)
  })
})

const person: KycFacts = {
  kind: 'individual',
  directorName: null,
  idType: 'passport',
  idIssuingCountry: 'NG',
  hasIdNumber: true,
  idExpiresOn: '2030-03-03',
  hasIdScan: true,
  hasCacCertificate: false,
  address: '14 Admiralty Way, Lekki',
  occupation: 'Engineer',
  pep: false,
  rcNumber: null,
}

describe('kycMissing', () => {
  it('finds a complete person complete', () => {
    expect(kycMissing(person)).toEqual([])
  })

  it("lists a person's gaps in the form's words", () => {
    expect(
      kycMissing({
        ...person,
        idIssuingCountry: null,
        idExpiresOn: null,
        hasIdScan: false,
        pep: null,
      }),
    ).toEqual(['Issuing country', 'ID expiry date', 'Photo or scan of the ID', 'PEP answer'])
    expect(
      kycMissing({ ...person, idType: 'nin', idIssuingCountry: null, idExpiresOn: null }),
    ).toEqual([])
  })

  it('asks a company for its director, RC number and CAC certificate, not an occupation', () => {
    const company: KycFacts = {
      ...person,
      kind: 'company',
      idType: 'nin',
      idIssuingCountry: null,
      idExpiresOn: null,
      address: null,
      occupation: null,
    }
    expect(kycMissing(company)).toEqual(["Director's full name", 'RC number', 'CAC certificate'])
    expect(
      kycMissing({
        ...company,
        directorName: 'Ebube Nwosu',
        rcNumber: 'RC 1567234',
        hasCacCertificate: true,
      }),
    ).toEqual([])
  })
})

describe('sourceOfFundsRequired', () => {
  const verified = { value: '5000000.0000', verifiedAt: '2026-12-01T09:00:00Z' }
  it('is always required with no rule or an unverified one', () => {
    expect(sourceOfFundsRequired(null, null)).toBe(true)
    expect(sourceOfFundsRequired({ ...verified, verifiedAt: null }, '100.00')).toBe(true)
  })

  it('is not required with a verified rule and no contract price yet', () => {
    expect(sourceOfFundsRequired(verified, null)).toBe(false)
  })

  it('follows the threshold once there is a price', () => {
    expect(sourceOfFundsRequired(verified, '4999999.99')).toBe(false)
    expect(sourceOfFundsRequired(verified, '5000000.00')).toBe(true)
    expect(sourceOfFundsRequired(verified, '85000000.00')).toBe(true)
  })
})
