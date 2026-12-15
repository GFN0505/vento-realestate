import { describe, expect, it } from 'vitest'
import { endSubscriptionInput, reasonFitsKind } from './ending-schema'

const base = {
  subscriptionId: '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f',
  expectedVersion: 3,
  kind: 'defaulted',
  reason: 'missed_payments',
  note: 'Four months behind',
  effectiveOn: '2026-12-15',
  expectedReceived: '25500000.00',
}

describe('endSubscriptionInput', () => {
  it('accepts a reason that fits the kind', () => {
    expect(endSubscriptionInput.safeParse(base).success).toBe(true)
    expect(reasonFitsKind('cancelled', 'offer_withdrawn')).toBe(true)
    expect(reasonFitsKind('defaulted', 'buyer_asked')).toBe(false)
  })

  it('refuses a reason from the other kind, on the reason field', () => {
    const r = endSubscriptionInput.safeParse({ ...base, reason: 'buyer_asked' })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['reason'])
  })

  it('needs a short why, and no unknown fields', () => {
    expect(endSubscriptionInput.safeParse({ ...base, note: 'x' }).success).toBe(false)
    expect(endSubscriptionInput.safeParse({ ...base, note: 'x'.repeat(501) }).success).toBe(false)
    expect(endSubscriptionInput.safeParse({ ...base, refund: '1.00' }).success).toBe(false)
  })
})
