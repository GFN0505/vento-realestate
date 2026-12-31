import { moneyText } from '@vento/shared'
import { Hono } from 'hono'
import { html } from 'hono/html'
import type { FakeTransport } from './fake'
import { fromKobo } from './money'

// The fake Paystack's checkout page (Finance slice 12 plan §4 "Public routes"): where the fake's
// Initialize sends the buyer in development, CI and e2e. **Pay** marks the checkout paid (Verify
// then answers a successful card payment) and **Cancel** leaves it abandoned; both go back to the
// callback with `?trxref=&reference=` as Paystack does. Mounted by app.ts only when the transport
// is the fake and never in production (env.ts refuses the fake there too). No card is asked for.

const PATH = '/api/fake-paystack/checkout/:reference'

function back(callbackUrl: string, reference: string): string {
  const url = new URL(callbackUrl)
  url.searchParams.set('trxref', reference)
  url.searchParams.set('reference', reference)
  return url.toString()
}

export function fakeCheckoutRoutes(transport: FakeTransport): Hono {
  const app = new Hono()

  app.get(PATH, (c) => {
    const reference = c.req.param('reference')
    const checkout = transport.checkouts.get(reference)
    if (!checkout) return c.text('No such checkout', 404)
    const amount = moneyText(fromKobo(checkout.input.amountKobo), 'NGN')
    c.header('Cache-Control', 'no-store')
    return c.html(html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Test checkout</title></head>
<body style="font:18px/1.5 system-ui,sans-serif;max-width:28em;margin:40px auto;padding:0 16px">
<h1 style="font-size:22px">Test checkout</h1>
<p>Paystack test payment of <strong>${amount}</strong>. No card is charged.</p>
<form method="post" action="${c.req.path}/pay"><button type="submit" style="min-height:44px;padding:0 20px">Pay</button></form>
<form method="post" action="${c.req.path}/cancel" style="margin-top:12px"><button type="submit" style="min-height:44px;padding:0 20px">Cancel</button></form>
</body></html>`)
  })

  app.post(`${PATH}/:action{pay|cancel}`, (c) => {
    const reference = c.req.param('reference')
    const checkout = transport.checkouts.get(reference)
    if (!checkout) return c.text('No such checkout', 404)
    if (checkout.state === 'open') {
      const paid = c.req.param('action') === 'pay'
      checkout.state = paid ? 'paid' : 'cancelled'
      checkout.paidAt = paid ? new Date().toISOString() : null
    }
    return c.redirect(back(checkout.input.callbackUrl, reference), 303)
  })

  return app
}
