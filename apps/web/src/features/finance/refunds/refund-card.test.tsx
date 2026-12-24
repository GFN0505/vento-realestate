import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { RefundSummary } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { femiRefund, SUB_ID } from './refund.fixture'
import { RefundCard } from './refund-card'
import { refundQuery } from './refund-queries'

holdNetwork()

function show(r: RefundSummary | null, onRecord = vi.fn()) {
  renderWithMe(
    <RefundCard subscriptionId={SUB_ID} onRecord={onRecord} />,
    testMe('finance'),
    undefined,
    (qc) => qc.setQueryData(refundQuery(SUB_ID).queryKey, r),
  )
  return onRecord
}

describe('Refund card', () => {
  it('shows what is due, what is paid, the terms, each payment, and Record refund payment', async () => {
    const onRecord = show(femiRefund)
    const card = screen.getByRole('region', { name: 'Refund' })
    expect(card).toHaveTextContent('Part paid')
    expect(card).toHaveTextContent('₦13,800,000.00 still to pay')
    expect(card).toHaveTextContent('₦10,000,000.00 paid so far')
    expect(card).toHaveTextContent('Received₦28,000,000.00')
    expect(card).toHaveTextContent('KeptClause 9.2 · 15%− ₦4,200,000.00')
    expect(card).toHaveTextContent('Refund due₦23,800,000.00')
    const payments = within(card).getByRole('list', { name: 'Refund payments' })
    expect(payments).toHaveTextContent(
      '25 Nov 2026 · Zenith Bank ··1234 · Ref TRF-0091 · Aisha Bello',
    )
    await userEvent
      .setup()
      .click(within(card).getByRole('button', { name: 'Record refund payment' }))
    expect(onRecord).toHaveBeenCalledOnce()
  })

  it('reads only, without Finance create, and once paid in full', () => {
    show({ ...femiRefund, can: { recordPayment: false } })
    expect(screen.queryByRole('button', { name: 'Record refund payment' })).toBeNull()
  })

  it('says Refund paid with nothing left to pay', () => {
    show({ ...femiRefund, status: 'paid', refunded: femiRefund.due, outstanding: '0.00' })
    const card = screen.getByRole('region', { name: 'Refund' })
    expect(card).toHaveTextContent('Refund paid ₦23,800,000.00')
    expect(card).not.toHaveTextContent('still to pay')
    expect(screen.queryByRole('button', { name: 'Record refund payment' })).toBeNull()
  })

  it('says how payments are recorded when none has been yet', () => {
    show({
      ...femiRefund,
      status: 'due',
      refunded: '0.00',
      outstanding: femiRefund.due,
      payments: [],
    })
    expect(
      screen.getByText('Nothing paid back yet. Record each payment once the bank has paid it.'),
    ).toBeVisible()
  })
})
