import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SubscriptionDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { saleAccountQuery } from '@/features/integrations/paystack/paystack-queries'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { SaleAccountLine } from './sale-account-line'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
holdNetwork()

const SALE = '0190a0c0-0000-7000-8000-000000005001'
const sale = (currency: 'NGN' | 'USD') =>
  ({ id: SALE, currency, buyer: { id: 'b', name: 'Adaeze Okonkwo' } }) as SubscriptionDetail
const ACCOUNT = {
  bankName: 'Wema Bank',
  accountNumber: '9930000737',
  accountName: 'VICTORIA GARDENS/ADAEZE OKONKWO',
  pausedByVento: false,
}
const flags = { features: [{ key: 'finance.paystack' as const, earlyAccess: false }] }
const withPaystack = testMe('sales', flags)
const finance = testMe('finance', flags)
const noSales = finance.member
  ? {
      ...finance,
      member: { ...finance.member, permissions: { ...finance.member.permissions, sales: [] } },
    }
  : finance

function show(
  currency: 'NGN' | 'USD',
  me = withPaystack,
  account: typeof ACCOUNT | null = ACCOUNT,
  onRequery?: () => void,
) {
  renderWithMe(<SaleAccountLine s={sale(currency)} onRequery={onRequery} />, me, undefined, (qc) =>
    qc.setQueryData(saleAccountQuery(SALE).queryKey, account),
  )
}

describe('Pay by transfer on the sale page', () => {
  it('shows the buyer’s own account with Copy for a naira sale', () => {
    show('NGN')
    expect(screen.getByText('Pay by transfer')).toBeVisible()
    expect(
      screen.getByText('Wema Bank · 9930000737 · VICTORIA GARDENS/ADAEZE OKONKWO'),
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: "Copy Adaeze Okonkwo's account number" }),
    ).toBeVisible()
  })

  it('shows nothing without an account, for a foreign sale, without Paystack or Sales view', () => {
    show('NGN', withPaystack, null)
    show('USD')
    show('NGN', testMe('sales'))
    // Without Sales view the sale's buyer details aren't theirs to see.
    show('NGN', noSales)
    expect(screen.queryByText('Pay by transfer')).toBeNull()
  })

  it('offers Check for a missed transfer under ⋯ to Finance create', async () => {
    const onRequery = vi.fn()
    show('NGN', finance, ACCOUNT, onRequery)
    await userEvent.click(screen.getByRole('button', { name: 'More for Pay by transfer' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Check for a missed transfer' }))
    expect(onRequery).toHaveBeenCalledOnce()
  })

  it('has no ⋯ for Sales, who can’t ask Paystack', () => {
    show('NGN', withPaystack, ACCOUNT, vi.fn())
    expect(screen.getByText('Pay by transfer')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'More for Pay by transfer' })).toBeNull()
  })

  it('keeps the account, Copy and the menu while Vento Real Estate has Paystack paused, marked so', () => {
    show('NGN', finance, { ...ACCOUNT, pausedByVento: true }, vi.fn())
    expect(
      screen.getByText('Wema Bank · 9930000737 · VICTORIA GARDENS/ADAEZE OKONKWO'),
    ).toBeVisible()
    expect(
      screen.getByText('Paused by Vento Real Estate — not on letters or the payment page'),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: /^Copy Adaeze Okonkwo/ })).toBeVisible()
    expect(screen.getByRole('button', { name: 'More for Pay by transfer' })).toBeVisible()
  })

  it('has no paused line while Paystack is on', () => {
    show('NGN')
    expect(screen.queryByText(/Paused by Vento Real Estate/)).toBeNull()
  })
})
