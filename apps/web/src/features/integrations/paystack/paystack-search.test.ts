import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { refreshRecords } from '@/features/approvals/use-decide'
import { VG } from './paystack.fixture'
import {
  POLL_FOR_MS,
  POLL_MS,
  pollEvery,
  restartPaystackPolling,
  virtualAccountsQuery,
} from './paystack-queries'
import { validateIntegrationsSearch } from './paystack-search'

describe('Integrations address', () => {
  it('reads a sheet and the company it is for', () => {
    expect(validateIntegrationsSearch({ sheet: 'connect', company: VG })).toEqual({
      sheet: 'connect',
      company: VG,
      panel: undefined,
      status: undefined,
      show: undefined,
      page: undefined,
    })
  })

  it('reads the panel with its chip and page, and drops what it doesn’t know', () => {
    expect(
      validateIntegrationsSearch({ panel: 'accounts', company: VG, status: 'active', page: '3' }),
    ).toMatchObject({ panel: 'accounts', status: 'active', page: 3 })
    expect(validateIntegrationsSearch({ sheet: 'delete', company: 'x', status: 'active' })).toEqual(
      {
        sheet: undefined,
        company: undefined,
        panel: undefined,
        status: undefined,
        show: undefined,
        page: undefined,
      },
    )
  })

  it('reads the settlements panel with All and its page, never an accounts chip', () => {
    expect(
      validateIntegrationsSearch({
        panel: 'settlements',
        company: VG,
        show: 'all',
        status: 'active',
        page: '2',
      }),
    ).toMatchObject({ panel: 'settlements', show: 'all', status: undefined, page: 2 })
    expect(validateIntegrationsSearch({ panel: 'accounts', show: 'all' }).show).toBeUndefined()
  })

  it('never takes a secret key from the address', () => {
    expect(validateIntegrationsSearch({ secretKey: 'sk_test_abc' })).not.toHaveProperty('secretKey')
  })
})

describe('Polling while buyers get their accounts', () => {
  it('reads every 5 seconds, slows down, and stops after 10 minutes', () => {
    expect(pollEvery('a', true, 0)).toBe(5_000)
    expect(pollEvery('a', true, 61_000)).toBe(10_000)
    expect(pollEvery('a', true, 200_000)).toBe(20_000)
    expect(pollEvery('a', true, POLL_FOR_MS)).toBe(false)
    expect(pollEvery('a', false, 0)).toBe(false)
  })

  it('polls afresh after Try again, a request or an approval, even once it gave up', () => {
    pollEvery('b', true, 0)
    expect(pollEvery('b', true, POLL_FOR_MS + 1)).toBe(false)
    restartPaystackPolling()
    expect(pollEvery('b', true, POLL_FOR_MS + 2)).toBe(POLL_MS)
    pollEvery('c', true, 0)
    expect(pollEvery('c', true, POLL_FOR_MS + 1)).toBe(false)
    refreshRecords(new QueryClient(), 'finance.paystack.connect')
    expect(pollEvery('c', true, POLL_FOR_MS + 2)).toBe(POLL_MS)
  })

  it('reads the panel again only while the company’s buyers are getting accounts', () => {
    type Interval = (q: { queryHash: string }) => number | false
    const every = (assigning: boolean) =>
      virtualAccountsQuery(VG, 'pending', 1, assigning).refetchInterval as unknown as Interval
    restartPaystackPolling()
    expect(every(true)({ queryHash: 'panel' })).toBe(POLL_MS)
    expect(every(false)({ queryHash: 'panel' })).toBe(false)
  })
})
