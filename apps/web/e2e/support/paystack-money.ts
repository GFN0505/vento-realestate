import { createHmac } from 'node:crypto'
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import { expect, type PaystackFixture, state } from './paystack'

/*
 * Finance slice 12's e2e support (plan §9 "e2e"): Victoria Gardens connected to the API's fake
 * Paystack (`paystack-state … connected`, apps/api/src/test/e2e-paystack-money.ts), and Paystack's
 * webhooks signed here with the key the spec made. A transfer's reference follows the fake's
 * grammar, `fake-tr-<kobo>-<customer code>-<n>`, so the fake's Verify confirms it. Nothing here
 * reaches Paystack.
 */

/** A test key, assembled at run time (the repo is public; push protection blocks key shapes). */
export const moneyKey = (tag = 'money') => ['sk', 'test', `${tag}${'0'.repeat(24)}a91c`].join('_')

export type Buyer = {
  customerCode: string
  accountNumber: string
  /** The buyer's sales in the company, oldest first. */
  saleIds: string[]
  saleId: string
}
export type Money = {
  accountRef: string
  buyers: Record<string, Omit<Buyer, 'saleId'>>
  key: string
}

/** Connects Victoria Gardens with a fresh key and gives its buyers their own accounts. */
export function connectVictoria(fixture: PaystackFixture): Money {
  const key = moneyKey()
  const world = state(fixture, 'connected', key) as unknown as Omit<Money, 'key'>
  return { ...world, key }
}

export const buyerOf = (money: Money, name: string): Buyer => {
  const b = money.buyers[name]
  const saleId = b?.saleIds[0]
  if (!b || !saleId) throw new Error(`${name} has no account`)
  return { ...b, saleId }
}

/** "2,479,167" → kobo, digits only (no floats). */
const koboOf = (naira: string) => `${naira.replace(/,/g, '')}00`

let sequence = 0

export type Transfer = { reference: string; body: string }

/**
 * A `charge.success` for a transfer of `naira` into `to`'s own account, as Paystack signs it.
 * `signedNaira` makes the signed amount differ from what Verify confirms; an unknown `to`
 * (a customer code no buyer has) is a transfer into an account Vento doesn't know.
 */
export function transfer(
  to: Pick<Buyer, 'customerCode'> & { accountNumber?: string },
  naira: string,
  o: { sender?: string; signedNaira?: string; narration?: string } = {},
): Transfer {
  sequence += 1
  const kobo = koboOf(naira)
  const reference = `fake-tr-${kobo}-${to.customerCode}-${Date.now().toString(36)}${sequence}`
  const body = JSON.stringify({
    event: 'charge.success',
    data: {
      id: 5_000_000_000 + (Date.now() % 1_000_000) + sequence,
      reference,
      amount: Number(koboOf(o.signedNaira ?? naira)),
      currency: 'NGN',
      channel: 'dedicated_nuban',
      customer: { customer_code: to.customerCode },
      authorization: {
        channel: 'dedicated_nuban',
        receiver_bank_account_number: to.accountNumber ?? null,
        sender_name: o.sender ?? null,
        narration: o.narration ?? null,
      },
    },
  })
  return { reference, body }
}

export const sign = (key: string, body: string) =>
  createHmac('sha512', key).update(body).digest('hex')

/** Posts a signed webhook to the company's address, as Paystack does. */
export function webhook(
  request: APIRequestContext,
  money: Money,
  t: Transfer,
  signature = sign(money.key, t.body),
) {
  return request.post(`/api/webhooks/paystack/${money.accountRef}`, {
    data: t.body,
    headers: { 'content-type': 'application/json', 'x-paystack-signature': signature },
  })
}

/** Sends `t` and expects Paystack's 200. */
export async function paid(request: APIRequestContext, money: Money, t: Transfer) {
  const res = await webhook(request, money, t)
  expect(res.status()).toBe(200)
}

/** The sale's payments card. */
export const paymentsCard = (page: Page) => page.getByRole('region', { name: 'Payments' })

/** Reloads the sale page until a receipt for `amount` shows; its number ("RCT-0012"). */
export async function receiptOnSale(page: Page, saleId: string, amount: string) {
  const row = paymentsCard(page)
    .getByRole('listitem')
    .filter({ hasText: amount })
    .getByRole('link', { name: /^RCT-\d{4}$/ })
  await expect(async () => {
    await page.goto(`/sales/subscriptions/${saleId}`)
    await expect(row.first()).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  return (await row.first().textContent()) ?? ''
}

/** A buyer's phone or laptop: no Vento Real Estate session, the link's page only. */
export async function asBuyer(browser: Browser, url: string, o: { phone?: boolean } = {}) {
  const context = await browser.newContext({
    permissions: ['clipboard-read', 'clipboard-write'],
    ...(o.phone && { viewport: { width: 375, height: 812 }, hasTouch: true }),
  })
  const page = await context.newPage()
  await page.goto(url)
  return { page, close: () => context.close() }
}

export const unmatchedLink = (page: Page, n: number) =>
  page.getByRole('link', { name: `Unmatched money in, ${n === 1 ? '1 payment' : `${n} payments`}` })
