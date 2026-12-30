import { describe, expect, it } from 'vitest'
import type { VerifiedTransaction } from '@/integrations/paystack/gateway'
import { checkoutClaim, classify } from './classify'

// What Verify's answer means (Finance slice 12 plan §2 rules 2, 4, 5; owner Q1), pure.

const ID = '01940000-0000-7000-8000-00000000abcd'

const v = (o: Partial<VerifiedTransaction> = {}): VerifiedTransaction => ({
  id: '4099260516',
  reference: 'T1',
  status: 'success',
  domain: 'test',
  amountKobo: '2550000000',
  requestedAmountKobo: null,
  feesKobo: '30000',
  currency: 'NGN',
  paidAt: '2026-12-30T23:30:00.000Z',
  channel: 'dedicated_nuban',
  customerCode: 'CUS_1',
  receiverAccountNumber: '9912345678',
  senderName: 'ADAEZE OKONKWO',
  narration: null,
  metadata: null,
  ...o,
})

const base = { reference: 'T1', mode: 'test' as const, liveKeys: false, signed: null }

describe('classify', () => {
  it('converts kobo exactly and dates the receipt by the Lagos day', () => {
    const c = classify({ ...base, verified: v() })
    expect(c).toMatchObject({ kind: 'match', facts: { amount: '25500000.00', fees: '300.00' } })
    // 23:30 UTC on 30 Dec is 00:30 on 31 Dec in Lagos.
    expect(c.kind === 'match' && c.facts.receivedOn).toBe('2026-12-31')
  })

  it('ignores Paystack’s final failures, another mode, and test money live', () => {
    for (const status of ['failed', 'abandoned', 'reversed']) {
      expect(classify({ ...base, verified: v({ status }) })).toEqual({
        kind: 'ignore',
        why: status,
      })
    }
    expect(classify({ ...base, verified: v({ domain: 'live' }) })).toMatchObject({
      why: 'mode_differs',
    })
    expect(classify({ ...base, liveKeys: true, verified: v() })).toMatchObject({
      why: 'test_payment',
    })
    expect(classify({ ...base, verified: v({ reference: 'T2' }) })).toMatchObject({
      why: 'reference_differs',
    })
  })

  it('asks again later for a payment Paystack hasn’t settled yet, never dropping it', () => {
    for (const status of ['pending', 'ongoing', 'processing', 'queued', 'something_new']) {
      expect(classify({ ...base, verified: v({ status }) })).toEqual({ kind: 'retry', why: status })
    }
    expect(classify({ ...base, verified: v({ paidAt: null }) })).toEqual({
      kind: 'retry',
      why: 'not_paid',
    })
  })

  it('refuses once an amount no money column holds (above 14 digits of kobo)', () => {
    expect(classify({ ...base, verified: v({ amountKobo: '100000000000000' }) })).toEqual({
      kind: 'ignore',
      why: 'amount_too_large',
    })
    expect(classify({ ...base, verified: v({ amountKobo: '99999999999999' }) })).toMatchObject({
      kind: 'match',
      facts: { amount: '999999999999.99' },
    })
  })

  it('queues another currency, and a signed amount or customer that differs', () => {
    expect(classify({ ...base, verified: v({ currency: 'USD' }) })).toMatchObject({
      kind: 'queue',
      reason: 'currency_not_ngn',
    })
    const signed = (amountKobo: string | null, customerCode: string | null) =>
      classify({ ...base, signed: { amountKobo, customerCode }, verified: v() })
    expect(signed('2550000001', null)).toMatchObject({ reason: 'amount_differs' })
    expect(signed(null, 'CUS_2')).toMatchObject({ reason: 'amount_differs' })
    expect(signed('2550000000', 'CUS_1')).toMatchObject({ kind: 'match' })
  })

  it('credits what was asked when Paystack added its charge on top (Q1)', () => {
    const c = classify({
      ...base,
      verified: v({ amountKobo: '101500', requestedAmountKobo: '100000' }),
    })
    expect(c).toMatchObject({ facts: { amount: '1000.00', charged: '1015.00', asked: '1000.00' } })
  })

  it('credits what was taken when the ask is above it, keeping the ask', () => {
    const c = classify({
      ...base,
      verified: v({ amountKobo: '90000', requestedAmountKobo: '100000' }),
    })
    expect(c).toMatchObject({ facts: { amount: '900.00', charged: '900.00', asked: '1000.00' } })
  })
})

describe('checkoutClaim: our reference decides, metadata only cross-checks', () => {
  it('finds the checkout by our reference, with metadata absent or agreeing', () => {
    expect(checkoutClaim(`vnt-${ID}`, undefined)).toEqual({ kind: 'checkout', id: ID })
    expect(checkoutClaim(`vnt-${ID}`, ID)).toEqual({ kind: 'checkout', id: ID })
  })

  it('is a conflict when they disagree or metadata claims a checkout on a reference not ours', () => {
    expect(checkoutClaim(`vnt-${ID}`, '01940000-0000-7000-8000-000000000000')).toEqual({
      kind: 'conflict',
    })
    expect(checkoutClaim(`vnt-${ID}`, 42)).toEqual({ kind: 'conflict' })
    expect(checkoutClaim('T7c1a0b2d3e4f', ID)).toEqual({ kind: 'conflict' })
  })

  it('is none for a plain transfer', () => {
    expect(checkoutClaim('T7c1a0b2d3e4f', null)).toEqual({ kind: 'none' })
    expect(checkoutClaim('vnt-not-a-uuid', '')).toEqual({ kind: 'none' })
  })
})
