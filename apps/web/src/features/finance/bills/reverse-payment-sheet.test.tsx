import type { QueryClient } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PreviewApprovalOutput } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { billFixture } from './bill.fixture'
import { paymentFixture } from './pay.fixture'
import { ReversePaymentSheet } from './reverse-payment-sheet'

const api = vi.hoisted(() => ({ reversePayment: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, finance: { bills: api } } }
})
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => api.reversePayment.mockReset())

const payment = paymentFixture()
const bill = billFixture({
  status: 'paid',
  version: 6,
  paid: '21070000.00',
  outstanding: '0.00',
  payments: [payment],
  can: { edit: false, send: false, void: false, pay: false, reversePayment: true },
})

function open(preview: PreviewApprovalOutput) {
  const onClose = vi.fn()
  renderWithMe(
    <ReversePaymentSheet open bill={bill} payment={payment} onClose={onClose} />,
    testMe('finance'),
    undefined,
    (qc: QueryClient) =>
      qc.setQueryData(
        orpc.approvals.preview.queryOptions({
          input: {
            actionKey: 'finance.bill_payment.reverse',
            subject: { type: 'bill_payment', id: payment.id },
            entityId: bill.entityId,
            ngnAmount: payment.settled,
          },
        }).queryKey,
        preview,
      ),
  )
  return onClose
}

const needs = (blocked: string | null = null): PreviewApprovalOutput => ({
  needed: true,
  chain: 'Needs approval by Finance or Owner.',
  policy: '',
  blocked,
  proceedsWithoutApprover: false,
  pendingRequestId: null,
})

describe('Reverse payment', () => {
  it('says what reversing does and who approves it', async () => {
    open(needs())
    expect(
      await screen.findByRole('dialog', { name: 'Reverse the 12 Dec 2026 payment?' }),
    ).toBeVisible()
    expect(
      screen.getByText(/₦21,070,000.00 goes back on what you owe BUA Distributors Ltd/),
    ).toBeVisible()
    expect(screen.getByText('Needs approval by Finance or Owner.')).toBeVisible()
    expect(screen.getByText('12 Dec 2026 · Wema ··6789 · ref 0045219877')).toBeVisible()
  })

  it('needs a reason, then sends it with the bill’s version for approval', async () => {
    const user = userEvent.setup()
    api.reversePayment.mockResolvedValue({ bill, notice: 'Sent to Olumide Bankole for approval' })
    const onClose = open(needs())
    await user.click(await screen.findByRole('button', { name: 'Send for approval' }))
    expect(await screen.findByText(/Say why in at least 3 characters/)).toBeVisible()
    expect(api.reversePayment).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('Reason'), 'Paid twice')
    await user.click(screen.getByRole('button', { name: 'Send for approval' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.reversePayment).toHaveBeenCalledWith({
      paymentId: payment.id,
      billVersion: 6,
      reason: 'Paid twice',
    })
    expect(toast.success).toHaveBeenCalledWith('Sent to Olumide Bankole for approval')
  })

  it('says why it can’t go when nobody else can approve, and keeps Send off', async () => {
    open(
      needs('Nobody else can approve this in Victoria Gardens Dev. Ltd. Ask an owner to add one.'),
    )
    expect(await screen.findByText(/Nobody else can approve this/)).toBeVisible()
    expect(screen.queryByLabelText('Reason')).toBeNull()
    expect(screen.getByRole('button', { name: 'Send for approval' })).toBeDisabled()
  })
})
