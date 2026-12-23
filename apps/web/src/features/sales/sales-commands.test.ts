import { RESCHEDULE_WORDS } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { commandScore } from '@/features/shell/command-filter'
import { RESCHEDULE_COMMAND, rescheduleTarget } from './reschedule-command'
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

describe('⌘K Reschedule plan', () => {
  const sale = { id: '01900000-0000-7000-8000-000000000098', canReschedule: true }

  it('reads as the shared words say', () => {
    expect(RESCHEDULE_COMMAND).toBe(RESCHEDULE_WORDS.command)
  })

  it('opens the sheet on the sale it was opened on', () => {
    expect(rescheduleTarget({ canEdit: true, finance: true, sale })).toEqual({
      kind: 'here',
      subscriptionId: sale.id,
    })
  })

  it('opens the picker elsewhere, or on a sale that can’t be rescheduled', () => {
    expect(rescheduleTarget({ canEdit: true, finance: true, sale: null })).toEqual({ kind: 'pick' })
    expect(
      rescheduleTarget({ canEdit: true, finance: true, sale: { ...sale, canReschedule: false } }),
    ).toEqual({ kind: 'pick' })
  })

  it('is only for Sales edit with finance on', () => {
    expect(rescheduleTarget({ canEdit: false, finance: true, sale })).toBeNull()
    expect(rescheduleTarget({ canEdit: true, finance: false, sale: null })).toBeNull()
  })
})
