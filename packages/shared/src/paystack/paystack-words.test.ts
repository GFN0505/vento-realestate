import { describe, expect, it } from 'vitest'
import { VIRTUAL_ACCOUNT_FAILURES } from './paystack-schema'
import {
  buyersExpectedWords,
  keyInUseMessage,
  keyWorksMessage,
  sameAccountWords,
  stillMissingMessage,
  VIRTUAL_ACCOUNT_FAILURE_WORDS,
} from './paystack-words'

// Finance slice 11 (plan §9, shared): every failure reason has words and a fix, and the words
// say "company", never "entity" (decision 0018).

describe('paystack words', () => {
  it('give every failure reason its words and a fix', () => {
    for (const f of VIRTUAL_ACCOUNT_FAILURES) {
      expect(VIRTUAL_ACCOUNT_FAILURE_WORDS[f].words.length).toBeGreaterThan(5)
      expect(VIRTUAL_ACCOUNT_FAILURE_WORDS[f].fix).toBeTruthy()
    }
  })

  it('say a key works with its mode and last 4 only', () => {
    expect(keyWorksMessage('live', 'a91c')).toBe('Live key ••••a91c works.')
    expect(keyWorksMessage('test', 'a91c')).toBe('Test key ••••a91c works.')
  })

  it('name the company a key is already connected for', () => {
    expect(keyInUseMessage('Vento Homes Ltd', false)).toBe(
      'This key is already connected for Vento Homes Ltd. Each company connects its own Paystack account.',
    )
    expect(keyInUseMessage('Victoria Gardens Dev. Ltd', true)).toBe(
      'This key is already connected for Victoria Gardens Dev. Ltd.',
    )
  })

  it('say what still blocks Try again, or nothing for Paystack-side reasons', () => {
    expect(stillMissingMessage('Chidi Eze', 'missing_phone')).toBe(
      'Chidi Eze still has no phone number.',
    )
    expect(stillMissingMessage('Chidi Eze', 'provider_error')).toBeNull()
  })

  it('never say entity', () => {
    const all = JSON.stringify(VIRTUAL_ACCOUNT_FAILURE_WORDS) + keyInUseMessage('X', false)
    expect(all.toLowerCase()).not.toContain('entity')
  })

  it('say what a key change does to buyers’ accounts, counted', () => {
    expect(sameAccountWords(null, 0)).toBe('First connection for this company')
    expect(sameAccountWords(true, 5)).toBe('Same Paystack account: buyers keep their accounts.')
    expect(sameAccountWords(false, 0)).toBe('A different Paystack account.')
    expect(sameAccountWords(false, 1)).toBe(
      "A different Paystack account: 1 buyer's account will be replaced. Letters already sent show the old numbers.",
    )
    expect(sameAccountWords(false, 212)).toContain("212 buyers' accounts will be replaced")
    expect(buyersExpectedWords(1)).toBe('1 buyer will get their own account')
    expect(buyersExpectedWords(0)).toBe('0 buyers will get their own account')
  })
})
