import { describe, expect, it } from 'vitest'
import { blankRegistration, registrationInput } from './registration-values'

const VENDOR = '0193a000-0000-7000-8000-000000000801'
const FILE = '0193a000-0000-7000-8000-000000000901'

describe('registration sheet values', () => {
  it('sends a registration with its certificate', () => {
    const result = registrationInput(
      VENDOR,
      { body: 'coren', bodyOther: 'ignored', number: 'R.48213', expiresOn: '2027-03-31' },
      FILE,
    )
    expect(result).toEqual({
      ok: true,
      input: {
        vendorId: VENDOR,
        body: 'coren',
        bodyOther: null,
        number: 'R.48213',
        expiresOn: '2027-03-31',
        certificateFileId: FILE,
      },
    })
  })

  it('asks for the body, number, expiry and certificate', () => {
    const result = registrationInput(VENDOR, blankRegistration(), null)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.problems).toMatchObject({
      body: 'Choose a body',
      number: 'Enter the registration number',
      expiresOn: 'Enter the expiry date on the certificate',
      certificate: 'Add the certificate, a PDF or a photo',
    })
  })

  it("needs an Other body's name", () => {
    const result = registrationInput(
      VENDOR,
      { body: 'other', bodyOther: '', number: 'N-221', expiresOn: '2027-01-01' },
      FILE,
    )
    expect(result.ok === false && result.problems.bodyOther).toBe('Name the body, e.g. NIOB')
  })

  it('starts a renewal on the body it renews', () => {
    const renewing = { body: 'other', bodyOther: 'NIOB' } as Parameters<typeof blankRegistration>[0]
    expect(blankRegistration(renewing)).toEqual({
      body: 'other',
      bodyOther: 'NIOB',
      number: '',
      expiresOn: '',
    })
  })
})
