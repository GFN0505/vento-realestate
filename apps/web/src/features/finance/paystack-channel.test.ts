import { describe, expect, it } from 'vitest'
import { channelText } from './paystack-channel'

describe("Paystack's channel in words", () => {
  it('names the channels Paystack uses', () => {
    expect(channelText('card')).toBe('Card')
    expect(channelText('dedicated_nuban')).toBe('Transfer to a dedicated account')
    expect(channelText('ussd')).toBe('USSD')
  })

  it('reads an unknown channel as words, never as a code', () => {
    expect(channelText('pay_with_bank_app')).toBe('Pay with bank app')
    expect(channelText('')).toBe('Paystack')
  })
})
