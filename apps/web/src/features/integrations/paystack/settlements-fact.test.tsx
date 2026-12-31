import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PaystackSettlementsLine } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { NO_SETTLEMENTS, SETTLEMENT, VG } from './paystack.fixture'
import { SettlementsFact } from './settlements-fact'
import { readAtText } from './settlements-words'
import type { PaystackActions } from './use-paystack-actions'

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const actions = {
  pending: null,
  cancelRequest: vi.fn(),
  retry: vi.fn(),
  retryEvents: vi.fn(),
  readSettlements: vi.fn(),
  disconnect: vi.fn(),
} satisfies PaystackActions
const onShow = vi.fn()

const show = (patch: Partial<PaystackSettlementsLine>, role: 'finance' | 'viewer' = 'finance') =>
  renderWithMe(
    <dl>
      <SettlementsFact
        line={{ ...NO_SETTLEMENTS, ...patch }}
        entityId={VG}
        actions={actions}
        onShow={onShow}
        onPreload={vi.fn()}
      />
    </dl>,
    testMe(role),
  )

const settled = {
  lastSettledOn: '2027-01-02',
  lastPaid: '6968167.00',
  currency: 'NGN',
  lastCheck: 'agrees' as const,
  readAt: '2027-01-03T05:02:00.000Z',
}

describe("The Paystack card's settlements line", () => {
  it('says there are none yet before the first read', () => {
    show({})
    expect(screen.getByText('No settlements yet')).toBeVisible()
  })

  it('names the last settlement and opens them all', async () => {
    show(settled)
    expect(screen.getByText('Last settlement 2 Jan · ₦6,968,167.00 · adds up')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Show settlements' }))
    expect(onShow).toHaveBeenCalledWith('all')
  })

  it('flags the newest that doesn’t add up in rose, and how many more, with Show', async () => {
    show({
      ...settled,
      lastSettledOn: '2027-01-14',
      lastCheck: 'differs',
      flagged: 2,
      flag: {
        id: SETTLEMENT,
        settledOn: '2027-01-14',
        check: 'differs',
        difference: '-2000.00',
        currency: 'NGN',
      },
    })
    expect(
      screen.getByText('Last settlement 14 Jan · ₦6,968,167.00 · ₦2,000.00 short of its payments'),
    ).toBeVisible()
    expect(
      screen.getByText(
        /Settlement on 14 Jan 2027 is ₦2,000.00 short of its payments\. Check it in Paystack\. 1 more needs a look\./,
      ),
    ).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Show flagged settlements' }))
    expect(onShow).toHaveBeenCalledWith('flagged')
  })

  it('says since when reads failed, with Read settlements now for Finance create', async () => {
    show({ ...settled, failing: true })
    expect(
      screen.getByText("Paystack's settlements couldn't be read since 3 Jan 2027"),
    ).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Read settlements now' }))
    expect(actions.readSettlements).toHaveBeenCalledWith(VG)
  })

  it('gives Finance view the warning without the button', () => {
    show({ ...settled, failing: true }, 'viewer')
    expect(screen.queryByRole('button', { name: 'Read settlements now' })).toBeNull()
  })
})

describe('A payout that isn’t in naira', () => {
  it('is never described as paid in naira', () => {
    show({
      ...settled,
      lastSettledOn: '2027-01-14',
      lastPaid: '100.00',
      currency: 'USD',
      lastCheck: 'not_naira',
      flagged: 1,
      flag: {
        id: SETTLEMENT,
        settledOn: '2027-01-14',
        check: 'not_naira',
        difference: '0.00',
        currency: 'USD',
      },
    })
    expect(screen.queryByText(/paid in NGN/)).toBeNull()
    expect(screen.queryByText(/₦100\.00/)).toBeNull()
  })
})

describe('When settlements were read', () => {
  it('says the time today, else the day, in Lagos', () => {
    const now = new Date('2027-01-03T12:00:00.000Z')
    expect(readAtText('2027-01-03T05:02:00.000Z', now)).toBe('Settlements read 06:02 today')
    expect(readAtText('2027-01-01T05:02:00.000Z', now)).toBe('Settlements read on 1 Jan 2027')
  })
})
