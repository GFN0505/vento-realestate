import { describe, expect, it } from 'vitest'
import { createFakeTransport, fakeCheckoutUrl } from './fake'
import { fakeCheckoutRoutes } from './fake-checkout.routes'
import type { InitializeInput } from './gateway'

// Finance slice 12 PR 2 (plan §9 "Gateway"): the fake's checkouts. Initialize answers the fake's
// own checkout page; Verify answers abandoned until Pay on it, then a card payment of the amount
// asked with the metadata sent; Cancel leaves it abandoned; another company's key never sees it.

const key = (extra = '') => ['sk', 'test', `${extra}${'a'.repeat(40)}`].join('_')
const ORIGIN = 'http://localhost:5173'
const REF = 'vnt-01940000-0000-7000-8000-000000000002'

const input = (reference = REF): InitializeInput => ({
  email: 'adaeze@example.com',
  amountKobo: '5000000',
  currency: 'NGN',
  reference,
  callbackUrl: `${ORIGIN}/pay/abcDEF0123456789abcdef/done`,
  metadata: { vento_checkout: reference.slice(4), vento_subscription: 'sale-1' },
  channels: ['card'],
})

describe('the fake Paystack’s checkouts', () => {
  it('answers its own page, abandoned until Pay, then the card payment asked', async () => {
    const t = createFakeTransport({ origin: ORIGIN })
    const g = t.bind(key(), { organizationId: 'org-1' })
    expect(await g.initializeTransaction(input())).toEqual({
      ok: true,
      data: { authorizationUrl: fakeCheckoutUrl(ORIGIN, REF), reference: REF },
    })
    expect(await g.verifyTransaction(REF)).toMatchObject({
      ok: true,
      data: { status: 'abandoned', paidAt: null, channel: 'card' },
    })
    const routes = fakeCheckoutRoutes(t)
    const page = await routes.request(`/api/fake-paystack/checkout/${REF}`)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('₦50,000.00')
    const pay = await routes.request(`/api/fake-paystack/checkout/${REF}/pay`, { method: 'POST' })
    expect(pay.status).toBe(303)
    expect(pay.headers.get('location')).toBe(
      `${ORIGIN}/pay/abcDEF0123456789abcdef/done?trxref=${REF}&reference=${REF}`,
    )
    expect(await g.verifyTransaction(REF)).toMatchObject({
      ok: true,
      data: {
        reference: REF,
        status: 'success',
        amountKobo: '5000000',
        currency: 'NGN',
        channel: 'card',
        metadata: { vento_checkout: REF.slice(4), vento_subscription: 'sale-1' },
      },
    })
  })

  it('Cancel leaves it abandoned; a second Initialize of one reference is refused', async () => {
    const t = createFakeTransport({ origin: ORIGIN })
    const g = t.bind(key(), { organizationId: 'org-1' })
    await g.initializeTransaction(input())
    expect(await g.initializeTransaction(input())).toMatchObject({ ok: false, status: 400 })
    const routes = fakeCheckoutRoutes(t)
    await routes.request(`/api/fake-paystack/checkout/${REF}/cancel`, { method: 'POST' })
    // Pay after Cancel changes nothing.
    await routes.request(`/api/fake-paystack/checkout/${REF}/pay`, { method: 'POST' })
    expect(await g.verifyTransaction(REF)).toMatchObject({ data: { status: 'abandoned' } })
    expect((await routes.request('/api/fake-paystack/checkout/vnt-unknown')).status).toBe(404)
  })

  it("another company's key never verifies the checkout", async () => {
    const t = createFakeTransport({ origin: ORIGIN })
    await t.bind(key(), { organizationId: 'org-1' }).initializeTransaction(input())
    const other = t.bind(key('b'), { organizationId: 'org-2' })
    expect(await other.verifyTransaction(REF)).toMatchObject({ ok: false, status: 404 })
  })

  it('requery answers yes', async () => {
    const g = createFakeTransport().bind(key(), { organizationId: 'org-1' })
    expect(
      await g.requeryDedicatedAccount({
        accountNumber: '1',
        providerSlug: 'x',
        date: '2026-12-30',
      }),
    ).toEqual({ ok: true, data: { queued: true } })
  })
})
