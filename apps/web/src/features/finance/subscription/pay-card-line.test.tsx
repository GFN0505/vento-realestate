import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PayLinkOutput, SubscriptionDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { PayCardLine } from './pay-card-line'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
holdNetwork()

const SALE = '0190a0c0-0000-7000-8000-000000005001'
const URL_ = 'https://realestate.ventoerp.com/pay/Xk3pQ9'
const sale = (patch: Partial<SubscriptionDetail> = {}) =>
  ({
    id: SALE,
    number: 'SUB-0142',
    currency: 'NGN',
    status: 'active',
    buyer: { id: 'b', name: 'Adaeze Okonkwo' },
    ...patch,
  }) as SubscriptionDetail
const flags = { features: [{ key: 'finance.paystack' as const, earlyAccess: false }] }

function show(link: PayLinkOutput, me = testMe('finance', flags), s = sale()) {
  renderWithMe(<PayCardLine s={s} />, me, undefined, (qc) =>
    qc.setQueryData(
      orpc.paystack.payLink.queryOptions({ input: { subscriptionId: SALE } }).queryKey,
      link,
    ),
  )
}

describe('Pay by card on the sale page', () => {
  it('shows the link with Copy payment link', async () => {
    const user = userEvent.setup()
    show({ url: URL_ })
    expect(screen.getByText('Pay by card')).toBeVisible()
    expect(screen.getByText('realestate.ventoerp.com/pay/Xk3pQ9')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Copy payment link' }))
    expect(await navigator.clipboard.readText()).toBe(URL_)
    expect(toast.success).toHaveBeenCalledWith('Payment link copied')
  })

  it('tells Finance why there is no link', () => {
    show({ url: null, why: "No email for Adaeze Okonkwo, so card links can't be sent." })
    expect(
      screen.getByText("· No email for Adaeze Okonkwo, so card links can't be sent.", {
        exact: false,
      }),
    ).toBeVisible()
  })

  it('shows Sales nothing when there is no link', () => {
    show({ url: null, why: 'No email' }, testMe('sales', flags))
    expect(screen.queryByText('Pay by card')).toBeNull()
  })

  it('shows nothing without Paystack, for a foreign or ended sale', () => {
    show({ url: URL_ }, testMe('finance'))
    show({ url: URL_ }, testMe('finance', flags), sale({ currency: 'USD' }))
    show({ url: URL_ }, testMe('finance', flags), sale({ status: 'cancelled' }))
    expect(screen.queryByText('Pay by card')).toBeNull()
  })
})
