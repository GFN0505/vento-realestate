import { describe, expect, it } from 'vitest'
import { companyFeePart, feeLines } from './paystack-fee'

// The company's part of Paystack's fee (Finance slice 13 plan §2 rule 1): fees − (charged −
// credited), signed, to the kobo; its lines Dr 6410 / Cr the gateway, the other way when negative.

const G = '0190a0c0-0000-7000-8000-00000000b009'

describe('companyFeePart', () => {
  it('is the whole fee when charges are not passed on', () => {
    expect(companyFeePart({ amount: '2479167.00', charged: '2479167.00', fees: '2000.00' })).toBe(
      '2000.00',
    )
  })
  it('takes off what the buyer paid towards it, to the kobo, both signs', () => {
    expect(companyFeePart({ amount: '500000.00', charged: '501500.00', fees: '1500.00' })).toBe(
      '0.00',
    )
    expect(companyFeePart({ amount: '500000.00', charged: '501000.00', fees: '1500.01' })).toBe(
      '500.01',
    )
    expect(companyFeePart({ amount: '500000.00', charged: '502000.00', fees: '1500.00' })).toBe(
      '-500.00',
    )
  })
})

describe('feeLines', () => {
  it('debits the fee and credits the gateway, with the gateway on both lines', () => {
    const lines = feeLines({
      amount: '1000.00',
      charged: '1000.00',
      fees: '115.00',
      gatewayAccountId: G,
    })
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({ side: 'debit', amount: '115.00' })
    expect(lines[1]).toMatchObject({ side: 'credit', amount: '115.00' })
  })
  it('is reversed when the buyer paid more than the fee, and none at zero', () => {
    const lines = feeLines({
      amount: '1000.00',
      charged: '1200.00',
      fees: '115.00',
      gatewayAccountId: G,
    })
    expect(lines[0]).toMatchObject({ side: 'credit', amount: '85.00' })
    expect(lines[1]).toMatchObject({ side: 'debit', amount: '85.00' })
    expect(
      feeLines({ amount: '1000.00', charged: '1115.00', fees: '115.00', gatewayAccountId: G }),
    ).toEqual([])
  })
})
