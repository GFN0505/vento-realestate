import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PaystackCompanyCard } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import {
  CONNECTION,
  cardFixture,
  connectionFixture,
  NO_SETTLEMENTS,
  REQUEST,
  VG,
  WEBHOOK,
  waitingFixture,
} from './paystack.fixture'
import { type CardHandlers, PaystackCard } from './paystack-card'
import type { PaystackActions } from './use-paystack-actions'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    to,
    search,
    children,
  }: {
    to: string
    search?: { id?: string }
    children: ReactNode
  }) => <a href={search?.id ? `${to}?id=${search.id}` : to}>{children}</a>,
}))
holdNetwork()

const actions = {
  pending: null,
  cancelRequest: vi.fn(),
  retry: vi.fn(),
  retryEvents: vi.fn(),
  readSettlements: vi.fn(),
  disconnect: vi.fn(),
} satisfies PaystackActions
const on: CardHandlers = {
  connect: vi.fn(),
  settlement: vi.fn(),
  disconnect: vi.fn(),
  showAccounts: vi.fn(),
  preloadConnect: vi.fn(),
  preloadAccounts: vi.fn(),
  showSettlements: vi.fn(),
  preloadSettlements: vi.fn(),
}

beforeEach(() => vi.clearAllMocks())

const show = (card: PaystackCompanyCard, role: 'finance' | 'viewer' = 'finance') =>
  renderWithMe(
    <PaystackCard card={card} actions={actions} on={on} />,
    testMe(role, { canSeeApprovals: role === 'finance' }),
  )
const card = () => screen.getByRole('region', { name: 'Paystack' })

describe('Paystack card', () => {
  it('says Vento Real Estate paused it, in the words chosen for customers, with what still works', () => {
    const paused = {
      by: 'company' as const,
      message: 'Card payments are off while we check a payout.',
      since: '2027-01-02T09:00:00.000Z',
    }
    show(cardFixture({ connection: connectionFixture(), paused }))
    const notice = within(card()).getByRole('status')
    expect(notice).toHaveTextContent('Paused by Vento Real Estate · Since 2 Jan 2027')
    expect(notice).toHaveTextContent('Card payments are off while we check a payout.')
    expect(notice).toHaveTextContent('bank transfers keep working')
    expect(card()).toHaveTextContent('Paused')
    expect(card()).not.toHaveTextContent('Connected')
  })

  it('shows a company’s own pause before it connects, with Connect outlined', () => {
    const paused = {
      by: 'company' as const,
      message: 'Off for now.',
      since: '2027-01-02T09:00:00.000Z',
    }
    show(cardFixture({ paused }))
    expect(within(card()).getByRole('status')).toHaveTextContent('Off for now.')
    expect(card()).toHaveTextContent('Not connected')
    expect(screen.getByRole('button', { name: 'Connect Paystack' })).toBeVisible()
  })

  it('says nothing about an everyone pause on a company that never connected', () => {
    const paused = {
      by: 'everyone' as const,
      message: 'Off for now.',
      since: '2027-01-02T09:00:00.000Z',
    }
    show(cardFixture({ paused }))
    expect(within(card()).queryByRole('status')).toBeNull()
    expect(screen.getByRole('button', { name: 'Connect Paystack' })).toBeVisible()
  })

  it('offers Connect Paystack to Finance edit when the company has none', async () => {
    show(cardFixture())
    expect(card()).toHaveTextContent('Not connected')
    expect(screen.getByText('Victoria Gardens Dev. Ltd')).toBeVisible()
    expect(screen.getByText('Card and transfer payments from buyers')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Connect Paystack' }))
    expect(on.connect).toHaveBeenCalledWith(VG)
  })

  it('lets a viewer read it without any action', () => {
    show(cardFixture({ canConnect: false }), 'viewer')
    expect(card()).toHaveTextContent('Not connected')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows who it waits for, the webhook address to copy, and Cancel request', async () => {
    show(waitingFixture())
    expect(card()).toHaveTextContent('Waiting for approval by Olumide Bankole')
    expect(card()).toHaveTextContent('Live · key ••••a91c')
    expect(card()).toHaveTextContent('Wema Bank ··6789')
    expect(card()).toHaveTextContent(WEBHOOK)
    expect(card()).toHaveTextContent('Live Webhook URL')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel request' }))
    expect(actions.cancelRequest).toHaveBeenCalledWith(REQUEST)
  })

  it('shows a live connection’s facts, with Show for the buyers who need attention', async () => {
    show(cardFixture({ connection: connectionFixture() }))
    expect(card()).toHaveTextContent('Connected')
    expect(card()).toHaveTextContent('Last event 2 min ago')
    expect(card()).toHaveTextContent('210 of 212 have their own account · 2 need attention')
    expect(screen.queryByText('Test')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(on.showAccounts).toHaveBeenCalledWith(VG, expect.objectContaining({ id: CONNECTION }))
  })

  it('marks a test key once, then just the key, and copies the webhook address', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    show(cardFixture({ connection: connectionFixture({ mode: 'test' }) }))
    expect(within(card()).getByText('Test')).toBeVisible()
    expect(card()).toHaveTextContent('Key ••••a91c')
    expect(card()).not.toHaveTextContent('Test · key')
    await userEvent.click(screen.getByRole('button', { name: 'Copy webhook address' }))
    expect(writeText).toHaveBeenCalledWith(WEBHOOK)
    expect(toast.success).toHaveBeenCalledWith('Webhook address copied')
  })

  it('offers Change keys, Change settlement account and Disconnect under ⋯', async () => {
    show(cardFixture({ connection: connectionFixture() }))
    await userEvent.click(
      screen.getByRole('button', { name: 'Paystack actions for Victoria Gardens Dev. Ltd' }),
    )
    await userEvent.click(screen.getByRole('menuitem', { name: 'Change settlement account' }))
    expect(on.settlement).toHaveBeenCalledWith(VG)
  })

  it('names a refused key on a rose banner with Change keys', async () => {
    const flag = {
      kind: 'key_rejected' as const,
      message: 'Paystack refused the key on 3 Jan 2027. Change keys.',
      at: '2027-01-03T10:00:00Z',
    }
    show(cardFixture({ connection: connectionFixture({ flag }) }))
    expect(screen.getByRole('status')).toHaveTextContent('Paystack refused the key on 3 Jan 2027')
    await userEvent.click(
      within(screen.getByRole('status')).getByRole('button', { name: 'Change keys' }),
    )
    expect(on.connect).toHaveBeenCalledWith(VG)
  })

  it('tries again when Paystack kept refusing accounts', async () => {
    const flag = {
      kind: 'refusing' as const,
      message: "Paystack refused 5 buyers' accounts in a row: Invalid phone",
      at: '2027-01-03T10:00:00Z',
    }
    show(cardFixture({ connection: connectionFixture({ flag }) }))
    await userEvent.click(
      within(screen.getByRole('status')).getByRole('button', { name: 'Try again' }),
    )
    expect(actions.retry).toHaveBeenCalledWith(VG)
  })

  it('says who disconnected it and offers Connect again', async () => {
    const ended = connectionFixture({
      status: 'disconnected',
      endedAt: '2027-01-03T09:00:00Z',
      endedBy: 'Aisha Bello',
    })
    show(cardFixture({ connection: ended }))
    expect(card()).toHaveTextContent(
      'Disconnected on 3 Jan 2027 by Aisha Bello. Accounts buyers already have keep working.',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Connect again' }))
    expect(on.connect).toHaveBeenCalledWith(VG)
  })

  it('shows a waiting settlement change apart from new keys, with See the request', async () => {
    const settlementRequest = {
      id: REQUEST,
      settlesTo: { id: 'z', label: 'Zenith Bank ··5566' },
      waitingFor: 'Olumide Bankole',
    }
    show(cardFixture({ connection: connectionFixture({ settlementRequest }) }))
    expect(card()).toHaveTextContent(
      'New settlement account Zenith Bank ··5566 · Waiting for approval by Olumide Bankole',
    )
    expect(card()).not.toHaveTextContent('New keys')
    expect(screen.getByRole('link', { name: 'See the request' })).toHaveAttribute(
      'href',
      `/approvals?id=${REQUEST}`,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Cancel request' }))
    expect(actions.cancelRequest).toHaveBeenCalledWith(REQUEST)
  })

  it('says when the last Paystack receipt came, or that none has yet', () => {
    const lastReceiptAt = new Date(Date.now() - 2 * 60_000).toISOString()
    show(
      cardFixture({
        connection: connectionFixture({
          payments: { lastReceiptAt, stuck: 0, settlements: NO_SETTLEMENTS },
        }),
      }),
    )
    expect(card()).toHaveTextContent('PaymentsLast receipt 2 min ago')
    expect(card()).not.toHaveTextContent("couldn't be checked")
  })

  it("offers Try again on payments Paystack couldn't confirm, for Finance create only", async () => {
    const stuck = cardFixture({
      connection: connectionFixture({
        payments: { lastReceiptAt: null, stuck: 2, settlements: NO_SETTLEMENTS },
      }),
    })
    show(stuck)
    expect(card()).toHaveTextContent('No payments yet')
    expect(card()).toHaveTextContent("2 payments couldn't be checked with Paystack")
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(actions.retryEvents).toHaveBeenCalledWith(VG)
  })

  it('shows a viewer the payments Paystack could not confirm without Try again', () => {
    const stuck = cardFixture({
      canConnect: false,
      connection: connectionFixture({
        payments: { lastReceiptAt: null, stuck: 1, settlements: NO_SETTLEMENTS },
      }),
    })
    show(stuck, 'viewer')
    expect(card()).toHaveTextContent("1 payment couldn't be checked with Paystack")
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })
})
