import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ApprovalRequestDetail } from '@vento/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { client } from '@/lib/orpc'
import { REQUEST_ID, testRequest } from '@/test/approvals'
import { holdNetwork } from '@/test/hold-network'
import { ApprovalDetail } from './approval-detail'

// B7 review U2–U3: the Owner reads the account buyers will pay into, and approving asks once in
// the plug-in's words, without an attestation.

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ navigate: vi.fn() }) }))
vi.mock('@/lib/orpc', async (original) => {
  const actual = await original<typeof import('@/lib/orpc')>()
  return { ...actual, client: { approvals: { decide: vi.fn(), cancel: vi.fn() } } }
})

holdNetwork()

const bank = (): ApprovalRequestDetail => {
  const base = testRequest()
  return {
    ...base,
    actionKey: 'finance.bank_account.show',
    approveLabel: 'Approve new bank details',
    summary: {
      ...base.summary,
      title: 'Change the bank details buyers see · Victoria Gardens Dev. Ltd',
      changes: [{ field: 'Account number', before: '0123456789', after: '0123456780' }],
      note: 'Letters already sent keep the details they show.',
      payInto: {
        bankName: 'Wema Bank',
        accountNumber: '0123456780',
        accountName: 'Collections',
        currency: 'NGN',
      },
      confirm: {
        title: 'Change where buyers pay Victoria Gardens Dev. Ltd?',
        body: 'Buyers will be told to pay into Wema Bank 0123456780 · Collections · NGN.',
        label: 'Approve new bank details',
      },
    },
  }
}

function renderDetail(detail: ApprovalRequestDetail) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <ApprovalDetail detail={detail} onDecided={vi.fn()} />
    </QueryClientProvider>,
  )
}

afterEach(() => vi.mocked(client.approvals.decide).mockReset())

describe('approving new bank details', () => {
  it('shows the account buyers will pay into above the decision', () => {
    renderDetail(bank())
    const callout = screen.getByRole('region', { name: 'Buyers will pay into' })
    expect(callout).toHaveTextContent('Wema Bank 0123456780')
    expect(callout).toHaveTextContent('Collections · NGN')
  })

  it('asks once in its own words, then approves without attesting', async () => {
    vi.mocked(client.approvals.decide).mockResolvedValue({ notice: 'Approved', ran: true })
    renderDetail(bank())
    await userEvent.click(screen.getByRole('button', { name: 'Approve new bank details' }))
    const confirm = screen.getByRole('alertdialog', {
      name: 'Change where buyers pay Victoria Gardens Dev. Ltd?',
    })
    expect(client.approvals.decide).not.toHaveBeenCalled()
    expect(confirm).toHaveTextContent('Wema Bank 0123456780 · Collections · NGN')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Approve new bank details' }))
    expect(client.approvals.decide).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      step: 1,
      decision: 'approve',
      comment: undefined,
    })
  })

  it('says a rejected new account stays off letters', () => {
    renderDetail({
      ...bank(),
      status: 'rejected',
      summary: { ...bank().summary, rejectedNote: 'The account is saved but stays off letters.' },
    })
    expect(screen.getByText('The account is saved but stays off letters.')).toBeVisible()
  })
})
