import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PaystackCompanyCard, PreviewApprovalOutput } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { CONNECTION, cardFixture, connectionFixture, REQUEST, VG, WEMA } from './paystack.fixture'
import { SettlementSheet } from './settlement-sheet'

const api = vi.hoisted(() => ({ changeSettlement: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, paystack: api } }
})
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const ZENITH = '0190a0c0-0000-7000-8000-00000000b002'
const options = [
  { id: WEMA, label: 'Wema Bank ··6789' },
  { id: ZENITH, label: 'Zenith Bank ··5566' },
]
const rule: PreviewApprovalOutput = {
  needed: true,
  chain: 'Needs approval by Owner.',
  policy: '',
  blocked: null,
  proceedsWithoutApprover: false,
  pendingRequestId: null,
}

function open(card: PaystackCompanyCard) {
  renderWithMe(
    <SettlementSheet open card={card} onClose={vi.fn()} />,
    testMe('finance'),
    undefined,
    (qc) =>
      qc.setQueryData(
        orpc.approvals.preview.queryOptions({
          input: {
            actionKey: 'finance.paystack.connect',
            subject: { type: 'paystack_company', id: VG },
            entityId: VG,
          },
        }).queryKey,
        rule,
      ),
  )
}
const send = () => screen.getByRole('button', { name: 'Send for approval' })

describe('Change settlement account', () => {
  it('says the account is the current one until another is chosen, then sends with Why?', async () => {
    // Still on its way: a second tap must not send it again.
    api.changeSettlement.mockReturnValue(new Promise(() => {}))
    open(cardFixture({ connection: connectionFixture(), settlementOptions: options }))
    expect(screen.getByText('This is the current account. Choose another.')).toBeVisible()
    expect(send()).toHaveAttribute('aria-disabled', 'true')
    await userEvent.selectOptions(screen.getByLabelText('Settles to'), ZENITH)
    await userEvent.type(screen.getByLabelText('Why?'), 'Payouts moved to Zenith')
    await userEvent.dblClick(send())
    await waitFor(() => expect(api.changeSettlement).toHaveBeenCalledTimes(1))
    expect(api.changeSettlement).toHaveBeenCalledWith({
      connectionId: CONNECTION,
      settlementAccountId: ZENITH,
      version: 1,
      reason: 'Payouts moved to Zenith',
    })
  })

  it('refuses up front while a change waits, with See the request', () => {
    const settlementRequest = {
      id: REQUEST,
      settlesTo: { id: ZENITH, label: 'Zenith Bank ··5566' },
      waitingFor: 'Olumide Bankole',
    }
    open(
      cardFixture({
        connection: connectionFixture({ settlementRequest }),
        settlementOptions: options,
      }),
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'A change for this company is already waiting for approval.',
    )
    expect(screen.getByRole('link', { name: 'See the request' })).toBeVisible()
    expect(screen.queryByLabelText('Why?')).toBeNull()
    expect(send()).toHaveAttribute('aria-disabled', 'true')
  })

  it('points to Bank accounts when the company has only one naira account', () => {
    open(cardFixture({ connection: connectionFixture() }))
    expect(screen.getByText(/Add another naira account in/)).toHaveTextContent(
      'Add another naira account in Bank accounts to change this.',
    )
    expect(screen.getByRole('link', { name: 'Bank accounts' })).toBeVisible()
    expect(send()).toHaveAttribute('aria-disabled', 'true')
  })
})
