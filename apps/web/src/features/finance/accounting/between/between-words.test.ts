import type { BetweenPair, BetweenSide } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { directionText, pairStatus, sideAccount, sideText } from './between-words'

const accounts = { receivableId: 'from', payableId: 'to' }
const side = (name: string, net: string, started = true): BetweenSide => ({
  id: name,
  name,
  started,
  net,
  accounts,
})
const pair = (over: Partial<BetweenPair> = {}): BetweenPair => ({
  a: side('Vento Homes Ltd', '570000000.00'),
  b: side('Victoria Gardens Dev. Ltd', '-570000000.00'),
  state: 'agrees',
  difference: '0.00',
  ...over,
})

describe('Between companies words', () => {
  it('says each side from its own books', () => {
    expect(sideText(side('Vento Homes Ltd', '570000000.00'), 'Victoria Gardens Dev. Ltd')).toBe(
      'Vento Homes Ltd: due from Victoria Gardens Dev. Ltd ₦570,000,000.00',
    )
    expect(directionText(side('Victoria Gardens Dev. Ltd', '-1.00'), 'Vento Homes Ltd')).toBe(
      'due to Vento Homes Ltd',
    )
  })
  it('says a side with nothing either way, and one whose books have not started', () => {
    expect(sideText(side('Lekki Pearl Estates Ltd', '0.00'), 'Vento Homes Ltd')).toBe(
      'Lekki Pearl Estates Ltd: nothing due to or from Vento Homes Ltd',
    )
    expect(directionText(side('Parkview', '0.00', false), 'Vento Homes Ltd')).toBe(
      'Books not started',
    )
  })
  it('opens Due to for a side that owes, Due from otherwise', () => {
    expect(sideAccount(side('A', '-1.00'))).toBe('to')
    expect(sideAccount(side('A', '1.00'))).toBe('from')
  })
  it('agrees, differs by the gap without its sign, or can’t compare yet', () => {
    expect(pairStatus(pair())).toEqual({ tone: 'emerald', text: 'Agrees' })
    expect(pairStatus(pair({ state: 'differs', difference: '-2500000.00' }))).toEqual({
      tone: 'amber',
      text: 'Differs by ₦2,500,000.00',
    })
    expect(pairStatus(pair({ state: 'cant_compare', difference: null }))).toEqual({
      tone: 'slate',
      text: "Can't compare yet",
    })
  })
})
