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
// The link's read, where a test wants it to fail; the others seed the cache and never call it.
const payLink = vi.hoisted(() => vi.fn())
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  const paystack = Reflect.get(real.orpc, 'paystack') as object
  const link = Reflect.get(paystack, 'payLink') as { queryOptions: (o: object) => object }
  const options = (o: object) => ({ ...link.queryOptions(o), queryFn: () => payLink() })
  return {
    ...real,
    orpc: new Proxy(real.orpc, {
      get: (target, key) =>
        key === 'paystack'
          ? new Proxy(paystack, {
              get: (inner, name) =>
                name === 'payLink' ? { ...link, queryOptions: options } : Reflect.get(inner, name),
            })
          : Reflect.get(target, key),
    }),
  }
})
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

  it('with the payment page, the link is the Payment page, without Paystack and in any currency', () => {
    const page = { features: [{ key: 'finance.payment_page' as const, earlyAccess: false }] }
    show({ url: URL_ }, testMe('finance', page), sale({ currency: 'GBP' }))
    expect(screen.getByText('Payment page')).toBeVisible()
    expect(screen.queryByText('Pay by card')).toBeNull()
    expect(screen.getByRole('button', { name: 'Copy payment link' })).toBeVisible()
  })

  const pageOn = { features: [{ key: 'finance.payment_page' as const, earlyAccess: false }] }

  it('with the payment page, tells Finance why there is no link under its own name', () => {
    const why = 'SUB-0142 is paid, so there is nothing to pay.'
    show({ url: null, why }, testMe('finance', pageOn))
    expect(screen.getByText(`· ${why}`, { exact: false })).toHaveTextContent('Payment page')
  })

  it('with the payment page, shows Sales nothing when there is no link', () => {
    show({ url: null, why: 'No link' }, testMe('sales', pageOn))
    expect(screen.queryByText('Payment page')).toBeNull()
  })

  it('with the payment page, shows nothing on an ended sale', () => {
    show({ url: URL_ }, testMe('finance', pageOn), sale({ status: 'lapsed' }))
    show({ url: URL_ }, testMe('finance', pageOn), sale({ status: 'completed' }))
    expect(screen.queryByText('Payment page')).toBeNull()
  })

  it('says when the link could not load, and Try again reads it again', async () => {
    const user = userEvent.setup()
    // Two failures (the query retries once), then the link.
    payLink.mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down'))
    payLink.mockResolvedValue({ url: URL_ })
    renderWithMe(<PayCardLine s={sale()} />, testMe('finance', pageOn))
    const alert = await screen.findByRole('alert', {}, { timeout: 5000 })
    expect(alert).toHaveTextContent("Payment pageCouldn't load the payment link.")
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('realestate.ventoerp.com/pay/Xk3pQ9')).toBeVisible()
  })

  it('names the line while the link is still being read', () => {
    renderWithMe(<PayCardLine s={sale()} />, testMe('finance', pageOn))
    expect(screen.getByText('Payment page')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy payment link' })).toBeNull()
  })
})
