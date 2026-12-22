import { describe, expect, it } from 'vitest'
import { kycFixture } from '../buyers/buyers.fixture'
import { hasChanges, kycFields, saveValues } from './kyc-values'

const none = { idNumber: null, idScanFileId: null, cacFileId: null }
const fresh = kycFixture({
  status: 'not_collected',
  idType: null,
  idMasked: null,
  idIssuingCountry: null,
  idExpiresOn: null,
  idScan: null,
  version: 1,
})

describe('saveValues', () => {
  it('sends only what changed, against the version the sheet read', () => {
    const k = kycFixture()
    const initial = kycFields(k)
    const checked = saveValues(initial, { ...initial, occupation: 'Midwife' }, k, none)
    expect(checked.ok && checked.input).toEqual({
      contactId: k.contactId,
      expectedVersion: 2,
      occupation: 'Midwife',
    })
  })

  it("checks a typed number by its type's rules, without repeating it", () => {
    const initial = kycFields(fresh)
    const checked = saveValues(initial, { ...initial, idType: 'nin' }, fresh, {
      ...none,
      idNumber: '000123456',
    })
    expect(!checked.ok && checked.problems.idNumber).toBe('NIN has 11 digits. This one has 9.')
  })

  it('accepts a partial first save, and sends a valid number once', () => {
    const initial = kycFields(fresh)
    const partial = saveValues(initial, { ...initial, idType: 'nin' }, fresh, none)
    expect(partial.ok && partial.input).toMatchObject({ idType: 'nin', idExpiresOn: null })
    const whole = saveValues(initial, { ...initial, idType: 'nin' }, fresh, {
      ...none,
      idNumber: '000-1234 5678',
    })
    expect(whole.ok && whole.input.idNumber).toBe('000-1234 5678')
  })

  it('asks for the number again when the type or issuing country of a saved one changes', () => {
    const k = kycFixture()
    const initial = kycFields(k)
    const country = saveValues(initial, { ...initial, idIssuingCountry: 'GB' }, k, none)
    expect(!country.ok && country.problems.idNumber).toBe('Type the ID number again for the new ID')
    const type = saveValues(initial, { ...initial, idType: 'nin' }, k, none)
    expect(!type.ok && type.problems.idNumber).toBeDefined()
  })

  it('needs a note for Other and for PEP yes', () => {
    const k = kycFixture()
    const initial = kycFields(k)
    const checked = saveValues(initial, { ...initial, sourceOfFunds: 'other', pep: true }, k, none)
    expect(!checked.ok && checked.problems).toMatchObject({
      sourceOfFundsNote: 'Tell us more about where the money comes from',
      pepNote: 'Say which public role, and the checks you did',
    })
  })
})

describe('hasChanges', () => {
  it('counts a typed number and new files, never what was typed', () => {
    const initial = kycFields(kycFixture())
    expect(hasChanges(initial, initial, none)).toBe(false)
    expect(hasChanges(initial, initial, { ...none, idNumber: 'x' })).toBe(true)
    expect(hasChanges(initial, initial, { ...none, idScanFileId: 'f' })).toBe(true)
  })
})
