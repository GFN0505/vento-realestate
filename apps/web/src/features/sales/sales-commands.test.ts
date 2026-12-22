import { describe, expect, it } from 'vitest'
import { commandScore } from '@/features/shell/command-filter'
import { buyerKeywords } from './sales-commands'

const tunde = { name: 'Tunde Bakare', email: 'tunde@example.com', phone: '+2348051182290' }

describe('buyerKeywords', () => {
  it('lets ⌘K match a buyer by name, email or the phone as typed at home or abroad', () => {
    const keywords = buyerKeywords(tunde, 'Tunde')
    for (const typed of ['Tunde', '0805 118', '805 118', 'tunde@example.com', '2348051182290']) {
      expect(commandScore('buyer:1', typed, keywords), typed).toBeGreaterThan(0)
    }
  })

  it('never offers an ID number', () => {
    expect(commandScore('buyer:1', '00012343921', buyerKeywords(tunde, ''))).toBe(0)
  })
})
