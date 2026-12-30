import { describe, expect, it } from 'vitest'
import {
  periodPaymentsInput,
  remitInput,
  remitStartInput,
  reverseRemittanceInput,
  taxesInput,
} from './taxes-schema'

// The Taxes inputs (Finance slice 10 plan §4): a period's key, the remittance's fields and their
// words.

const ENTITY = '0190a000-0000-7000-8000-000000000001'
const ACCOUNT = '0190a000-0000-7000-8000-000000000002'
const nrs = { entityId: ENTITY, month: '2026-12', authority: 'nrs', state: null } as const
const remit = {
  ...nrs,
  requestKey: crypto.randomUUID(),
  paidOn: '2027-01-15',
  collectionAccountId: ACCOUNT,
  reference: '  NRS-WHT-2027-01-0048817 ',
  expectedAmount: '892000',
  expectedCount: 2,
}

const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.error?.issues.map((i) => i.message) ?? []

describe('a period’s key', () => {
  it('names a state for a state IRS and none for the NRS', () => {
    expect(remitStartInput.safeParse(nrs).success).toBe(true)
    expect(remitStartInput.safeParse({ ...nrs, authority: 'state', state: 'Ogun' }).success).toBe(
      true,
    )
    expect(remitStartInput.safeParse({ ...nrs, state: 'Ogun' }).success).toBe(false)
    expect(remitStartInput.safeParse({ ...nrs, authority: 'state' }).success).toBe(false)
  })

  it('takes a month as YYYY-MM only', () => {
    expect(taxesInput.safeParse({ month: '2026-12' }).success).toBe(true)
    expect(taxesInput.safeParse({ month: '2026-13' }).success).toBe(false)
    expect(taxesInput.safeParse({ month: '2026-12-01' }).success).toBe(false)
    expect(taxesInput.safeParse({ month: '2026-12', extra: 1 }).success).toBe(false)
  })

  it('pages a period’s payments, all by default', () => {
    expect(periodPaymentsInput.parse(nrs)).toMatchObject({ filter: 'all', page: 1, pageSize: 25 })
  })
})

describe('recording a remittance', () => {
  it('trims the reference and normalises the amount it expects', () => {
    expect(remitInput.parse(remit)).toMatchObject({
      reference: 'NRS-WHT-2027-01-0048817',
      expectedAmount: '892000.00',
    })
  })

  it('asks for the authority’s receipt reference', () => {
    expect(messages(remitInput.safeParse({ ...remit, reference: '  ' }))).toEqual([
      'Add the NRS receipt reference.',
    ])
    expect(
      messages(
        remitInput.safeParse({ ...remit, authority: 'state', state: 'Ogun', reference: '' }),
      ),
    ).toEqual(['Add the Ogun State IRS receipt reference.'])
    expect(messages(remitInput.safeParse({ ...remit, reference: 'x'.repeat(61) }))).toEqual([
      'Use 60 characters or fewer',
    ])
  })

  it('refuses an amount it can’t have shown and no payments', () => {
    expect(remitInput.safeParse({ ...remit, expectedAmount: '1.234' }).success).toBe(false)
    expect(remitInput.safeParse({ ...remit, expectedCount: 0 }).success).toBe(false)
  })
})

describe('reversing a remittance', () => {
  it('takes the remittance and a trimmed reason of 3 to 300 characters, nothing else', () => {
    const ok = reverseRemittanceInput.parse({ remittanceId: ENTITY, reason: '  Wrong account.  ' })
    expect(ok.reason).toBe('Wrong account.')
    for (const bad of [
      { remittanceId: ENTITY, reason: ' no ' },
      { remittanceId: ENTITY, reason: 'x'.repeat(301) },
      { remittanceId: 'nope', reason: 'Wrong account.' },
      { remittanceId: ENTITY, reason: 'Wrong account.', amount: '1.00' },
    ]) {
      expect(reverseRemittanceInput.safeParse(bad).success).toBe(false)
    }
    expect(
      messages(reverseRemittanceInput.safeParse({ remittanceId: ENTITY, reason: 'no' })),
    ).toEqual(['Say why in at least 3 characters'])
  })
})
