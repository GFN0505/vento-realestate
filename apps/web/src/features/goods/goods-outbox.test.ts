import { GOODS_MESSAGES } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { HALIMA, newDelivery } from '../site-diary/outbox/outbox.test-helpers'
import type { GoodsEntry } from '../site-diary/outbox/types'
import { deliveryDates } from './goods-outbox'

const now = new Date('2026-12-07T10:00:00Z')

function refused(message: string): GoodsEntry {
  return {
    ...newDelivery(HALIMA, { savedAt: '2026-11-30T07:10:00.000Z' }),
    kind: 'goods',
    photoCount: 1,
    bytes: 1,
    status: 'refused',
    attempts: 1,
    nextAttemptAt: null,
    refusal: { reason: 'over_receipt', message, at: '2026-11-30T08:00:00Z' },
  }
}

describe('delivery dates', () => {
  it('keeps an edited delivery’s day, save time and waiting', () => {
    expect(deliveryDates(refused('Only 50 bags are left.'), now, true)).toEqual({
      savedAt: '2026-11-30T07:10:00.000Z',
      receivedOn: '2026-11-30',
      waited: true,
    })
  })

  it('starts again from today only when it waited too long', () => {
    expect(deliveryDates(refused(GOODS_MESSAGES.receivedOnTooOldQueued), now, true)).toEqual({
      savedAt: now.toISOString(),
      receivedOn: '2026-12-07',
      waited: false,
    })
  })

  it('dates a new delivery today, waiting when saved with no signal', () => {
    expect(deliveryDates(null, now, false)).toMatchObject({
      receivedOn: '2026-12-07',
      waited: true,
    })
  })
})
