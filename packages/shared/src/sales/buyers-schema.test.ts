import { describe, expect, it } from 'vitest'
import {
  createBuyerInput,
  matchContactsInput,
  newBuyerInput,
  updateBuyerInput,
} from './buyers-schema'
import { saveKycInput } from './kyc-schema'

const ID = '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f'

const buyer = {
  kind: 'individual',
  name: 'Ifeoma Nnaji',
  phone: '+44 7700 900123',
  country: 'gb',
} as const

describe('buyer inputs', () => {
  it('takes a new buyer with an E.164 phone and a listed country', () => {
    expect(newBuyerInput.parse(buyer)).toMatchObject({ phone: '+447700900123', country: 'GB' })
  })

  it('refuses a phone without its country code, and a country off the list', () => {
    const phone = newBuyerInput.safeParse({ ...buyer, phone: '07700 900123' })
    expect(phone.error?.issues[0]?.message).toMatch(/country code/)
    const country = newBuyerInput.safeParse({ ...buyer, country: 'XX' })
    expect(country.error?.issues[0]?.message).toBe('Choose a country from the list')
  })

  it('takes either an existing contact or a new one', () => {
    expect(createBuyerInput.safeParse({ contactId: ID, country: 'NG' }).success).toBe(true)
    expect(createBuyerInput.safeParse(buyer).success).toBe(true)
    expect(createBuyerInput.safeParse({ contactId: ID, name: 'Chidi Eze' }).success).toBe(false)
  })

  it('needs a reason of 3 characters or more to create anyway', () => {
    const r = newBuyerInput.safeParse({
      ...buyer,
      duplicateOverride: { reason: 'no', contactIds: [ID] },
    })
    expect(r.success).toBe(false)
  })

  it('checks a duplicate only with a key to check', () => {
    expect(matchContactsInput.safeParse({}).success).toBe(false)
    expect(matchContactsInput.safeParse({ email: 'Chidi.Eze@Gmail.com' }).data?.email).toBe(
      'chidi.eze@gmail.com',
    )
  })

  it('leaves out of an update what was not sent', () => {
    expect(updateBuyerInput.parse({ id: ID, expectedVersion: 2, city: '' })).toEqual({
      id: ID,
      expectedVersion: 2,
      city: null,
    })
  })
})

describe('KYC save input', () => {
  const base = { contactId: ID, expectedVersion: 1 }

  it('normalises the ID number and checks it against its type without echoing it', () => {
    expect(saveKycInput.parse({ ...base, idType: 'nin', idNumber: '000 1234-5678' }).idNumber).toBe(
      '00012345678',
    )
    const r = saveKycInput.safeParse({ ...base, idType: 'nin', idNumber: '000123456' })
    expect(r.error?.issues.map((i) => i.message)).toEqual(['NIN has 11 digits. This one has 9.'])
    expect(JSON.stringify(r.error)).not.toContain('000123456')
  })

  it('needs a note for Other and for a PEP', () => {
    const r = saveKycInput.safeParse({ ...base, sourceOfFunds: 'other', pep: true })
    expect(r.error?.issues.map((i) => i.path.join('.'))).toEqual(['sourceOfFundsNote', 'pepNote'])
  })
})
