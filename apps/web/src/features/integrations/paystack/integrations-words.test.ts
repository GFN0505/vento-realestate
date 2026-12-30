import { PAYSTACK_DVA_UNAVAILABLE_MESSAGE } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { firstChip } from './accounts-words'
import { firstToConnect } from './integrations-sheets'
import {
  buyersText,
  cardState,
  disconnectedText,
  isLocalAddress,
  modeText,
  paystackSaid,
  stateBadge,
  testBuyersText,
  webhookText,
} from './integrations-words'
import {
  cardFixture,
  connectionFixture,
  PARKVIEW,
  preparedFixture,
  VG,
  waitingFixture,
} from './paystack.fixture'

const NOW = new Date('2027-01-03T12:00:00Z')

describe('Integrations words', () => {
  it('names each card state with a badge that says it in words', () => {
    expect(stateBadge(cardFixture())).toEqual({ tone: 'slate', label: 'Not connected' })
    expect(stateBadge(waitingFixture())).toEqual({ tone: 'amber', label: 'Waiting for approval' })
    expect(stateBadge(cardFixture({ connection: connectionFixture() }))).toEqual({
      tone: 'emerald',
      label: 'Connected',
    })
    const flagged = connectionFixture({
      flag: { kind: 'key_rejected', message: 'Paystack refused the key.', at: NOW.toISOString() },
    })
    expect(stateBadge(cardFixture({ connection: flagged })).label).toBe('Needs attention')
    const ended = connectionFixture({ status: 'disconnected', endedAt: NOW.toISOString() })
    expect(cardState(cardFixture({ connection: ended }))).toBe('disconnected')
  })

  it('shows a key only by its mode and last 4', () => {
    expect(modeText('live', 'a91c')).toBe('Live · key ••••a91c')
    expect(modeText('test', '0000')).toBe('Test · key ••••0000')
  })

  it('says when the last webhook came, and warns after a quiet day with accounts out', () => {
    const recent = connectionFixture({ lastEventAt: '2027-01-03T11:58:00Z' })
    expect(webhookText(recent, NOW)).toEqual({ text: 'Last event 2 min ago', quiet: false })
    const none = connectionFixture({
      lastEventAt: null,
      connectedAt: '2027-01-03T10:00:00Z',
    })
    expect(webhookText(none, NOW).text).toBe('No events yet')
    const quiet = connectionFixture({ lastEventAt: '2027-01-01T10:00:00Z' })
    expect(webhookText(quiet, NOW)).toEqual({
      text: 'No events from Paystack in 24 hours. Check the webhook address in Paystack.',
      quiet: true,
    })
  })

  it('counts buyers with their own account, those being set up and those needing attention', () => {
    expect(buyersText(connectionFixture())).toEqual({
      text: '210 of 212 have their own account',
      attention: '2 need attention',
    })
    const running = connectionFixture({
      virtualAccounts: { active: 140, pending: 72, failed: 1, needed: 213 },
    })
    expect(buyersText(running)).toEqual({
      text: 'Giving buyers their own accounts · 140 of 213',
      attention: '1 needs attention',
    })
    const off = connectionFixture({
      dva: { status: 'unavailable', bankName: null, message: null },
    })
    expect(buyersText(off).text).toBe(PAYSTACK_DVA_UNAVAILABLE_MESSAGE)
  })

  it('says who disconnected and when', () => {
    const ended = connectionFixture({
      status: 'disconnected',
      endedAt: '2027-01-03T09:00:00Z',
      endedBy: 'Aisha Bello',
    })
    expect(disconnectedText(ended)).toBe('Disconnected on 3 Jan 2027 by Aisha Bello')
  })

  it('says where buyers get accounts and how many will', () => {
    expect(testBuyersText(preparedFixture())).toBe(
      'Buyers can get their own accounts at Wema Bank. 212 buyers with open naira sales will get one.',
    )
    expect(testBuyersText(preparedFixture({ buyersExpected: 1 }))).toContain('1 buyer with')
  })

  it('knows a local address Paystack can’t reach', () => {
    expect(isLocalAddress('http://localhost:5173/api/webhooks/paystack/x')).toBe(true)
    expect(isLocalAddress('https://app.realestate.ventoerp.com/api/webhooks/paystack/x')).toBe(
      false,
    )
  })
})

describe('Show and ⌘K pick for the member', () => {
  it('opens Show on who needs attention, then who is being set up, then who has one', () => {
    expect(firstChip({ failed: 2, pending: 5 })).toBe('failed')
    expect(firstChip({ failed: 0, pending: 5 })).toBe('pending')
    expect(firstChip({ failed: 0, pending: 0 })).toBe('active')
  })

  it('connects first a company with a naira account to settle to', () => {
    const none = cardFixture({ entity: { id: PARKVIEW, name: 'Parkview' }, settlementOptions: [] })
    const ready = cardFixture()
    expect(firstToConnect([none, ready])?.entity.id).toBe(VG)
    expect(firstToConnect([none])?.entity.id).toBe(PARKVIEW)
    expect(firstToConnect([cardFixture({ connection: connectionFixture() })])).toBeUndefined()
  })

  it('shows the product’s words for unavailable accounts, and Paystack’s own after', () => {
    const dva = { status: 'unavailable' as const, bankName: null, message: 'Feature unavailable' }
    const c = connectionFixture({ dva })
    expect(buyersText(c).text).toBe(PAYSTACK_DVA_UNAVAILABLE_MESSAGE)
    expect(paystackSaid(dva)).toBe('Paystack said: Feature unavailable')
    expect(paystackSaid({ ...dva, message: null })).toBeNull()
  })
})
