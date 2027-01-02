import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { RefundSummary } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RecordRefundSheet } from './record-refund-sheet'
import { femiRefund, SUB_ID, zenithPayment } from './refund.fixture'
import { refundAccountsQuery } from './refund-queries'

const api = vi.hoisted(() => ({ recordPayment: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, finance: { refunds: api } } }
})
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}))
vi.mock('@/lib/use-sheet-guard', () => ({
  useSheetGuard: () => ({
    asking: false,
    ask: vi.fn(),
    keepEditing: vi.fn(),
    discard: vi.fn(),
    release: vi.fn(),
  }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T10:00:00+01:00') })
  api.recordPayment.mockReset()
  toast.success.mockReset()
})

const ENTITY = '01900000-0000-7000-8000-0000000000e1'
const zenith = {
  id: zenithPayment.account.id,
  entityId: ENTITY,
  entityName: 'Lekki Pearl Estates Ltd',
  kind: 'bank' as const,
  bankCode: '057',
  bankName: 'Zenith Bank',
  accountName: 'Lekki Pearl Estates Ltd',
  accountNumber: '1012341234',
  currency: 'NGN' as const,
  showOnLetters: true,
  archived: false,
  inUse: true,
  version: 1,
  statementMapping: null,
  waiting: null,
}

function open(r: RefundSummary = femiRefund, accounts = [zenith], onClose = vi.fn()) {
  renderWithMe(
    <RecordRefundSheet
      open
      refund={r}
      sale={{
        subscriptionId: SUB_ID,
        line: 'Femi Adebayo · SUB-0098 · Lekki Pearl C-12',
        entityId: ENTITY,
        entityName: 'Lekki Pearl Estates Ltd',
        number: 'SUB-0098',
        endedOn: '2026-11-20',
      }}
      onClose={onClose}
    />,
    testMe('finance'),
    undefined,
    (qc) =>
      qc.setQueryData(refundAccountsQuery(ENTITY, r.currency).queryKey, {
        items: accounts,
        page: 1,
        pageSize: 100,
        total: accounts.length,
      }),
  )
  return onClose
}

describe('Record refund payment', () => {
  it('starts at what is still due, today, from the only account; names the amount on the button', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.recordPayment.mockResolvedValue({
      payment: { ...zenithPayment, amount: '13800000.00' },
      refund: { ...femiRefund, status: 'paid', outstanding: '0.00' },
    })
    const onClose = open()
    expect(screen.getByText(/still due of ₦23,800,000.00/)).toBeVisible()
    expect(screen.getByLabelText('Amount')).toHaveValue('13,800,000.00')
    expect(screen.getByLabelText('Paid on')).toHaveValue('2026-12-20')
    expect(screen.getByLabelText('From account')).toHaveDisplayValue('Zenith Bank ··1234 · NGN')
    await user.type(screen.getByLabelText('Reference (optional)'), 'TRF-0102')
    await user.click(screen.getByRole('button', { name: 'Record ₦13,800,000.00 refund' }))
    const sent = api.recordPayment.mock.calls[0]?.[0]
    expect(sent).toMatchObject({
      refundId: femiRefund.id,
      amount: '13800000.00',
      paidOn: '2026-12-20',
      collectionAccountId: zenith.id,
      bankReference: 'TRF-0102',
      fx: null,
    })
    expect(sent.requestKey).toMatch(/^[0-9a-f-]{36}$/)
    expect(toast.success).toHaveBeenCalledWith('Refund of ₦13,800,000.00 recorded')
    expect(onClose).toHaveBeenCalled()
  })

  it('never offers a gateway account, even one listed first', () => {
    const gateway = {
      ...zenith,
      id: '01900000-0000-7000-8000-0000000000f9',
      kind: 'gateway' as const,
      bankCode: null,
      bankName: 'Paystack',
      accountName: 'Paystack · Lekki Pearl Estates Ltd',
      accountNumber: null,
    }
    open(femiRefund, [gateway as unknown as typeof zenith, zenith])
    const from = screen.getByLabelText('From account')
    expect(from).toHaveDisplayValue('Zenith Bank ··1234 · NGN')
    expect(from).not.toHaveTextContent('Paystack')
  })

  it('refuses more than is still due before sending', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    open()
    await user.clear(screen.getByLabelText('Amount'))
    await user.type(screen.getByLabelText('Amount'), '13800000.01')
    // Said as the field is left, and the button never names an amount it can't record.
    await user.tab()
    expect(screen.getByText('Only ₦13,800,000.00 is still due.')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Record refund' }))
    expect(api.recordPayment).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Pay all ₦13,800,000.00' }))
    expect(screen.getByRole('button', { name: 'Record ₦13,800,000.00 refund' })).toBeEnabled()
  })

  it('refuses a day before the sale ended', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    open()
    const day = screen.getByLabelText('Paid on')
    await user.clear(day)
    await user.type(day, '2026-11-19')
    await user.click(screen.getByRole('button', { name: /Record .* refund/ }))
    expect(screen.getByText('Pick 20 Nov 2026 or later: SUB-0098 ended then.')).toBeVisible()
    expect(api.recordPayment).not.toHaveBeenCalled()
  })

  it('keeps everything typed and says why when the server refuses (someone paid part meanwhile)', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.recordPayment.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'Only ₦3,800,000.00 is still due.',
        data: { reason: 'over_due' },
      }),
    )
    open()
    await user.click(screen.getByRole('button', { name: 'Record ₦13,800,000.00 refund' }))
    expect(await screen.findByText('Only ₦3,800,000.00 is still due.')).toBeVisible()
    expect(screen.getByLabelText('Amount')).toHaveValue('13,800,000.00')
  })

  it('puts a refusal about the date at Paid on, not in the footer', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.recordPayment.mockRejectedValue(
      new ORPCError('BAD_REQUEST', {
        message: 'Pick 20 Nov 2026 or later: SUB-0098 ended then.',
        data: { reason: 'paid_on' },
      }),
    )
    open()
    await user.click(screen.getByRole('button', { name: 'Record ₦13,800,000.00 refund' }))
    expect(await screen.findByText('Pick 20 Nov 2026 or later: SUB-0098 ended then.')).toBeVisible()
    expect(screen.getByLabelText('Paid on')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByRole('alert', { name: /couldn/ })).toBeNull()
  })

  it('asks for the rate on a foreign refund, and shows the naira beside the amount', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    open({ ...femiRefund, currency: 'GBP', due: '15000.00', outstanding: '5000.00' }, [
      { ...zenith, currency: 'GBP' as never, bankName: 'GTBank' },
    ])
    await user.click(screen.getByRole('button', { name: 'Record £5,000.00 refund' }))
    expect(api.recordPayment).not.toHaveBeenCalled()
    expect(screen.getByText('Pick where the rate came from')).toBeVisible()
    await user.type(screen.getByLabelText('FX rate · 1 GBP ='), '1960')
    expect(screen.getByText('≈ ₦9,800,000.00')).toBeVisible()
  })

  it('says the company has no account in the plan’s currency', () => {
    open(femiRefund, [])
    expect(
      screen.getByText(/Lekki Pearl Estates Ltd has no NGN account to pay the refund from/),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open Bank accounts' })).toBeVisible()
  })
})
