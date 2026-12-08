import { describe, expect, it } from 'vitest'
import {
  blankBuyer,
  buyerFields,
  createValues,
  existingValues,
  keptLine,
  rebaseBuyer,
  splitPhone,
  updateValues,
} from './buyer-values'
import { contactFixture, matchFixture } from './buyers.fixture'

const ifeoma = {
  ...blankBuyer(),
  name: 'Ifeoma Nnaji',
  phoneCountry: 'GB',
  phoneNational: '07700 900123',
  country: 'GB',
}

describe('createValues', () => {
  it('joins the country code and the number into E.164', () => {
    const checked = createValues(ifeoma, null)
    expect(checked.ok && checked.input).toMatchObject({ phone: '+447700900123', country: 'GB' })
  })

  it("puts the schema's words beside the fields", () => {
    const checked = createValues({ ...blankBuyer(), phoneNational: '12' }, null)
    expect(checked.ok).toBe(false)
    if (checked.ok) return
    expect(checked.problems.name).toBe('Enter a name of at least 2 characters')
    expect(checked.problems.phone).toMatch(/with its country code/)
    expect(checked.problems.country).toBe('Choose a country from the list')
  })

  it("sends Create anyway's reason with only the matches it may name", () => {
    const hidden = matchFixture({ id: null, name: null, canOpen: false })
    const checked = createValues(ifeoma, {
      reason: 'Her brother',
      matches: [matchFixture(), hidden],
    })
    expect(checked.ok && checked.input).toMatchObject({
      duplicateOverride: {
        reason: 'Her brother',
        contactIds: [matchFixture().id],
      },
    })
    const allHidden = createValues(ifeoma, { reason: 'Her brother', matches: [hidden] })
    expect(allHidden.ok && allHidden.input).toMatchObject({
      duplicateOverride: { reason: 'Her brother', contactIds: [] },
    })
    const short = createValues(ifeoma, { reason: 'x', matches: [matchFixture()] })
    expect(!short.ok && short.problems.reason).toBe('Say why this is a different person or company')
  })

  it('sends no RC number for a person', () => {
    const checked = createValues({ ...ifeoma, rcNumber: 'RC 1' }, null)
    expect(checked.ok && checked.input).toMatchObject({ rcNumber: '' })
  })
})

describe('editing', () => {
  it('reads an E.164 phone back into its code and number', () => {
    expect(splitPhone('+447911123456', 'GB')).toEqual({
      phoneCountry: 'GB',
      phoneNational: '7911123456',
    })
    // Canada shares +1 with the US: the contact's own country wins.
    expect(splitPhone('+14165550123', 'CA').phoneCountry).toBe('CA')
  })

  it('sends only what changed, against the version the sheet read', () => {
    const chidi = contactFixture()
    const initial = buyerFields(chidi)
    const checked = updateValues(initial, { ...initial, city: 'Salford' }, chidi, null)
    expect(checked.ok && checked.input).toEqual({
      id: chidi.id,
      expectedVersion: 3,
      city: 'Salford',
    })
  })

  it('keeps both people’s changes on Check the latest, naming the ones they both made', () => {
    const initial = buyerFields(contactFixture())
    const mine = { ...initial, city: 'Salford', email: 'chidi@new.example.com' }
    const theirs = { ...initial, city: 'Stockport', address: '1 New Road' }
    const { fields, both } = rebaseBuyer(initial, mine, theirs)
    expect(fields).toMatchObject({
      city: 'Salford',
      email: 'chidi@new.example.com',
      address: '1 New Road',
    })
    expect(both).toEqual(['city'])
  })
})

describe('Use existing', () => {
  it('sends only what the sheet knows; the server keeps what the contact has', () => {
    const checked = existingValues(contactFixture().id, { ...blankBuyer(), country: 'NG' })
    expect(checked.ok && checked.input).toEqual({
      contactId: contactFixture().id,
      email: undefined,
      country: 'NG',
      city: undefined,
      timeZone: undefined,
    })
  })

  it('says which details it kept', () => {
    expect(keptLine(['email', 'country'])).toBe('Kept their email and country.')
    expect(keptLine(['timeZone'])).toBe('Kept their time zone.')
    expect(keptLine([])).toBeNull()
  })
})
