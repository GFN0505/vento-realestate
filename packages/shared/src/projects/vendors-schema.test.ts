import { describe, expect, it } from 'vitest'
import {
  addRegistrationInput,
  createVendorInput,
  listVendorsInput,
  removeRegistrationInput,
  updateVendorInput,
} from './vendors-schema'

const ID = '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f'

const vendor = {
  kind: 'company',
  name: 'BUA Distributors Ltd',
  roles: ['vendor'],
  trades: ['cement_blocks'],
  vatRegistered: true,
} as const

const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.error?.issues.map((i) => i.message) ?? []

describe('create vendor input', () => {
  it('accepts a vendor and normalises its RC number, TIN and email', () => {
    const v = createVendorInput.parse({
      ...vendor,
      rcNumber: 'rc-1234567',
      tin: '1234 5678-0001',
      email: 'Sales@BUA.ng',
      phone: '0803 123 4567',
      paymentTerms: '',
    })
    expect(v).toMatchObject({
      rcNumber: 'RC 1234567',
      tin: '12345678-0001',
      email: 'sales@bua.ng',
      paymentTerms: null,
    })
  })

  it('needs a role and at least one trade, at most five, each once', () => {
    expect(messages(createVendorInput.safeParse({ ...vendor, roles: [] }))).toContain(
      'Choose vendor, contractor or both',
    )
    expect(messages(createVendorInput.safeParse({ ...vendor, trades: [] }))).toContain(
      'Choose at least one trade',
    )
    const six = ['steel', 'roofing', 'glazing', 'haulage', 'plumbing', 'electrical']
    expect(messages(createVendorInput.safeParse({ ...vendor, trades: six }))).toContain(
      'Choose up to 5 trades',
    )
    expect(
      messages(createVendorInput.safeParse({ ...vendor, trades: ['steel', 'steel'] })),
    ).toContain('Choose each trade once')
  })

  it('refuses a short name, a bad email or phone, and unknown fields', () => {
    expect(messages(createVendorInput.safeParse({ ...vendor, name: 'B' }))).toContain(
      'Enter a name of at least 2 characters',
    )
    expect(messages(createVendorInput.safeParse({ ...vendor, email: 'bua' }))).toContain(
      'Enter an email like sales@company.ng',
    )
    expect(messages(createVendorInput.safeParse({ ...vendor, phone: 'call me' }))).toContain(
      'Enter a phone number like 0803 123 4567',
    )
    expect(createVendorInput.safeParse({ ...vendor, organizationId: ID }).success).toBe(false)
  })

  it('keeps a TIN for companies only: a person’s tax ID is their NIN', () => {
    const message =
      "Leave TIN blank for a person. A person's tax ID is their NIN, and we don't store it yet."
    expect(
      messages(createVendorInput.safeParse({ ...vendor, kind: 'individual', tin: '12345678' })),
    ).toContain(message)
    expect(createVendorInput.safeParse({ ...vendor, kind: 'individual', tin: '' }).success).toBe(
      true,
    )
    expect(
      messages(
        updateVendorInput.safeParse({ id: ID, expectedVersion: 1, kind: 'individual', tin: '1' }),
      ),
    ).toContain(message)
  })

  it('defaults VAT registered to no', () => {
    const { vatRegistered: _, ...rest } = vendor
    expect(createVendorInput.parse(rest).vatRegistered).toBe(false)
  })
})

describe('update vendor input', () => {
  it('leaves unsent fields undefined and clears a blank one', () => {
    const v = updateVendorInput.parse({ id: ID, expectedVersion: 2, tin: '' })
    expect(v.tin).toBeNull()
    expect(v.phone).toBeUndefined()
    expect(v.name).toBeUndefined()
  })
})

describe('registration inputs', () => {
  const reg = {
    vendorId: ID,
    body: 'coren',
    number: 'R.12345',
    expiresOn: '2027-03-31',
    certificateFileId: ID,
  } as const

  it('accepts a past expiry date, and drops an Other name for a named body', () => {
    const v = addRegistrationInput.parse({ ...reg, expiresOn: '2026-10-01', bodyOther: 'NIOB' })
    expect(v).toMatchObject({ expiresOn: '2026-10-01', bodyOther: null })
  })

  it('needs the name of an Other body', () => {
    expect(messages(addRegistrationInput.safeParse({ ...reg, body: 'other' }))).toContain(
      'Name the body, e.g. NIOB',
    )
    expect(addRegistrationInput.parse({ ...reg, body: 'other', bodyOther: 'NIOB' }).bodyOther).toBe(
      'NIOB',
    )
  })

  it('refuses an expiry before 2000 and a short number', () => {
    expect(messages(addRegistrationInput.safeParse({ ...reg, expiresOn: '1999-12-31' }))).toContain(
      'Enter the expiry date on the certificate',
    )
    expect(messages(addRegistrationInput.safeParse({ ...reg, number: 'R' }))).toContain(
      'Enter the registration number',
    )
  })

  it('needs a reason of at least 3 characters to remove one', () => {
    expect(messages(removeRegistrationInput.safeParse({ id: ID, reason: 'no' }))).toContain(
      'Say why, e.g. wrong certificate uploaded',
    )
  })
})

describe('list vendors input', () => {
  it('lists live vendors unless the Archived chip asks', () => {
    expect(listVendorsInput.parse({})).toMatchObject({ archived: false, page: 1 })
    expect(listVendorsInput.safeParse({ registration: 'valid' }).success).toBe(false)
  })
})

describe('vendor roles (Sales slice 2, risk 2)', () => {
  it('accept only vendor and contractor, so the vendor sheet never sets a buyer', () => {
    expect(
      createVendorInput.safeParse({ ...vendor, roles: ['vendor', 'contractor'] }).success,
    ).toBe(true)
    expect(createVendorInput.safeParse({ ...vendor, roles: ['buyer'] }).success).toBe(false)
    expect(
      updateVendorInput.safeParse({ id: ID, expectedVersion: 1, roles: ['vendor', 'buyer'] })
        .success,
    ).toBe(false)
  })
})
