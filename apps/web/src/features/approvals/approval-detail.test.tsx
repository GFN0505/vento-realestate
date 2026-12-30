import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ApprovalRequestDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { client } from '@/lib/orpc'
import { REQUEST_ID, testRequest } from '@/test/approvals'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { ApprovalDetail } from './approval-detail'

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ navigate: vi.fn() }) }))
vi.mock('@/lib/orpc', async (original) => {
  const actual = await original<typeof import('@/lib/orpc')>()
  return {
    ...actual,
    client: { approvals: { decide: vi.fn(), cancel: vi.fn() } },
  }
})

holdNetwork()

function renderDetail(detail: ApprovalRequestDetail, onDecided = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <ApprovalDetail detail={detail} onDecided={onDecided} />
    </QueryClientProvider>,
  )
  return { onDecided }
}

afterEach(() => {
  vi.mocked(client.approvals.decide).mockReset()
  vi.mocked(client.approvals.cancel).mockReset()
})

describe('ApprovalDetail', () => {
  it('shows Field · Before · After, the reason and the steps as a list', () => {
    renderDetail(testRequest())
    const table = screen.getByRole('table', { name: 'What changes' })
    expect(within(table).getByRole('rowheader', { name: 'Projects & construction' })).toBeVisible()
    expect(screen.getByText('“Site engineers now raise POs”', { exact: false })).toBeVisible()
    const steps = screen.getByRole('list', { name: 'Steps' })
    expect(within(steps).getByText('Owner or Admin, waiting for you')).toBeInTheDocument()
  })

  it('shows the request’s note beside its title', () => {
    renderDetail(
      testRequest({
        summary: { ...testRequest().summary, note: 'Undo available until 9 Dec 2026' },
      }),
    )
    expect(screen.getByText('Undo available until 9 Dec 2026')).toBeVisible()
  })

  it('approves at once with the button that names the effect', async () => {
    vi.mocked(client.approvals.decide).mockResolvedValue({ notice: 'Approved', ran: true })
    const { onDecided } = renderDetail(testRequest())
    await userEvent.click(screen.getByRole('button', { name: 'Approve role change' }))
    expect(client.approvals.decide).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      step: 1,
      decision: 'approve',
      comment: undefined,
    })
    await vi.waitFor(() => expect(onDecided).toHaveBeenCalled())
  })

  it('needs a comment to reject, and sends it', async () => {
    vi.mocked(client.approvals.decide).mockResolvedValue({ notice: 'Rejected', ran: false })
    renderDetail(testRequest())
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a comment to reject.')
    expect(client.approvals.decide).not.toHaveBeenCalled()
    await userEvent.type(screen.getByLabelText(/Comment/), 'Not for site staff')
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }))
    expect(client.approvals.decide).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'reject', comment: 'Not for site staff' }),
    )
  })

  it('clears the reject error once Approve is pressed', async () => {
    vi.mocked(client.approvals.decide).mockResolvedValue({ notice: 'Approved', ran: true })
    renderDetail(testRequest())
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }))
    expect(screen.getByText('Enter a comment to reject.')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Approve role change' }))
    expect(screen.queryByText('Enter a comment to reject.')).toBeNull()
  })

  it('shows your own request with Cancel my request instead of the buttons', () => {
    renderDetail(
      testRequest({
        isOwn: true,
        canDecide: false,
        canCancel: true,
        reviewerHint: 'Aisha Bello (Finance) will review it.',
      }),
    )
    expect(screen.getByRole('note')).toHaveTextContent(
      'This is your own request. Aisha Bello (Finance) will review it. You can cancel it while it waits.',
    )
    expect(screen.getByRole('button', { name: 'Cancel my request' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Approve role change' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
  })

  it('says why someone excluded by the action cannot decide', () => {
    const reason = "This change gives access you don't have, so another owner or admin approves it."
    renderDetail(testRequest({ canDecide: false, blockedReason: reason }))
    expect(screen.getByText(reason)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
  })

  it('asks once before approving an irreversible action, with the amount', async () => {
    vi.mocked(client.approvals.decide).mockResolvedValue({ notice: 'Approved', ran: true })
    const amount = { value: '55720000.00', currency: 'NGN' as const, ngnValue: '55720000.00' }
    renderDetail(
      testRequest({
        irreversible: true,
        amount,
        summary: { ...testRequest().summary, title: 'November payroll', amount },
        approveLabel: 'Approve & pay ₦55.72m',
      }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Approve & pay ₦55.72m' }))
    expect(client.approvals.decide).not.toHaveBeenCalled()
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent('November payroll · ₦55,720,000')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve & pay ₦55.72m' }))
    expect(client.approvals.decide).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'approve', requestId: REQUEST_ID }),
    )
  })

  it('asks the approver to confirm the statement, and sends their attestation', async () => {
    vi.mocked(client.approvals.decide).mockResolvedValue({ notice: 'Approved', ran: true })
    const notice =
      'Our buyers have been told their name, email and phone go to Paystack to give them their own payment account.'
    renderDetail(
      testRequest({
        actionKey: 'finance.paystack.connect',
        confirmOnApprove: true,
        summary: {
          ...testRequest().summary,
          title: 'Connect Paystack · Victoria Gardens Dev. Ltd',
          confirm: {
            title: 'Connect Paystack for Victoria Gardens Dev. Ltd?',
            body: `${notice} Approving confirms this.`,
            label: 'Approve connection',
          },
        },
        approveLabel: 'Approve connection',
      }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Approve connection' }))
    expect(client.approvals.decide).not.toHaveBeenCalled()
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent('Connect Paystack for Victoria Gardens Dev. Ltd?')
    expect(dialog).toHaveTextContent(notice)
    expect(dialog).toHaveTextContent(
      "Paystack, the company's payment processor, then holds each buyer's name, email and phone",
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve connection' }))
    expect(client.approvals.decide).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'approve', requestId: REQUEST_ID, attested: true }),
    )
  })

  it('sends no attestation for an action that confirms nothing', async () => {
    vi.mocked(client.approvals.decide).mockResolvedValue({ notice: 'Approved', ran: true })
    renderDetail(testRequest())
    await userEvent.click(screen.getByRole('button', { name: testRequest().approveLabel }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(vi.mocked(client.approvals.decide).mock.calls[0]?.[0]).not.toHaveProperty('attested')
  })

  describe('a reschedule request', () => {
    const SALE = '01900000-0000-7000-8000-000000000098'
    const reschedule = (patch: Partial<ApprovalRequestDetail> = {}) =>
      testRequest({
        actionKey: 'sales.schedule.reschedule',
        status: 'expired',
        canDecide: false,
        endedNote: 'A payment landed after this was asked. Ask again.',
        summary: {
          ...testRequest().summary,
          title: 'Reschedule SUB-0098',
          subjectRef: { kind: 'reschedule', subscriptionId: SALE },
        },
        ...patch,
      })
    const asRole = (detail: ApprovalRequestDetail, role: 'sales' | 'finance', finance = true) =>
      renderWithMe(
        <ApprovalDetail detail={detail} onDecided={vi.fn()} />,
        testMe(role, { features: finance ? [{ key: 'finance', earlyAccess: false }] : [] }),
      )

    it('offers Ask again on an expired request to Sales edit, opening the sale on the sheet', () => {
      asRole(reschedule(), 'sales')
      expect(screen.getByText('A payment landed after this was asked. Ask again.')).toBeVisible()
      expect(screen.getByRole('link', { name: 'Ask again' })).toHaveAttribute(
        'href',
        `/sales/subscriptions/${SALE}?sheet=reschedule&again=${REQUEST_ID}`,
      )
    })

    it('offers no Ask again on a request still waiting', () => {
      asRole(reschedule({ status: 'pending', endedNote: null }), 'sales')
      expect(screen.queryByRole('link', { name: 'Ask again' })).toBeNull()
    })

    it('offers no Ask again to Finance, who can’t edit sales', () => {
      asRole(reschedule(), 'finance')
      expect(screen.queryByRole('link', { name: 'Ask again' })).toBeNull()
    })

    it('offers no Ask again with payments off', () => {
      asRole(reschedule(), 'sales', false)
      expect(screen.queryByRole('link', { name: 'Ask again' })).toBeNull()
    })

    it('offers no Ask again on another action that expired', () => {
      asRole(reschedule({ summary: testRequest().summary }), 'sales')
      expect(screen.queryByRole('link', { name: 'Ask again' })).toBeNull()
    })
  })
})
