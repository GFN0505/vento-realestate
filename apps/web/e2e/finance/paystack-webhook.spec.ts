import type { Page } from '@playwright/test'
import {
  card,
  clipboard,
  expect,
  fits,
  openIntegrations,
  state,
  test,
  toast,
} from '../support/paystack'
import {
  asBuyer,
  buyerOf,
  connectVictoria,
  moneyKey,
  paid,
  paymentsCard,
  receiptOnSale,
  sign,
  transfer,
  unmatchedLink,
  webhook,
} from '../support/paystack-money'

// J-FIN-02 steps 2–4 (Finance slice 12): Victoria Gardens is connected to the fake Paystack.
// Adaeze's transfer to her own account becomes a receipt recorded by Paystack; Emeka's reaches
// both his sales and makes two receipts with one reference; a repeat changes nothing and a bad
// signature is refused; money Vento can't place for certain waits in Unmatched money in with its
// reason; Adaeze pays by card from the sale's payment link; Check for a missed transfer finds a
// transfer that arrived but wasn't processed; Try again checks payments Paystack didn't answer
// for. Every other control on these screens: paystack-money-click.spec.ts.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

const DVA = 'Transfer to a dedicated account'

/** A receipt fact's value, by its label. */
const fact = (page: Page, label: string) =>
  page
    .getByRole('term')
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator('xpath=following-sibling::dd[1]')

test('transfers and card payments become receipts; anything uncertain waits in the queue', async ({
  signIn,
  fixture,
  request,
  browser,
}) => {
  const money = connectVictoria(fixture)
  const adaeze = buyerOf(money, 'Adaeze Okonkwo')
  const emeka = buyerOf(money, 'Emeka Obi')
  const aisha = await signIn('finance')

  // 1. Adaeze transfers ₦2,479,167 to her own account: a receipt, recorded by Paystack.
  const first = transfer(adaeze, '2,479,167', { sender: 'ADAEZE OKONKWO' })
  await paid(request, money, first)
  const rct = await receiptOnSale(aisha, adaeze.saleId, '₦2,479,167.00')
  await paymentsCard(aisha).getByRole('link', { name: rct }).click()
  await expect(aisha.getByRole('heading', { level: 1 })).toContainText(rct)
  await expect(fact(aisha, 'Recorded by')).toContainText(/^Paystack · /)
  await expect(fact(aisha, 'Channel')).toHaveText(DVA)
  await expect(aisha.getByText(first.reference)).toBeVisible()
  await fits(aisha)

  // 2. Emeka's ₦30,000,000 reaches both his sales: two receipts, one reference.
  const both = transfer(emeka, '30,000,000', { sender: 'EMEKA OBI' })
  await paid(request, money, both)
  const [older, newer] = emeka.saleIds
  expect(newer).toBeDefined()
  const one = await receiptOnSale(aisha, older ?? '', '₦25,500,000.00')
  await paymentsCard(aisha).getByRole('link', { name: one }).click()
  await expect(aisha.getByText(both.reference)).toBeVisible()
  const other = newer ?? ''
  const two = await receiptOnSale(aisha, other, '₦4,500,000.00')
  expect(two).not.toBe(one)
  await paymentsCard(aisha).getByRole('link', { name: two }).click()
  await expect(aisha.getByText(both.reference)).toBeVisible()

  // 3. The same body again changes nothing; a body the key didn't sign is refused.
  await paid(request, money, both)
  const refused = await webhook(request, money, both, sign(moneyKey('wrong'), both.body))
  expect(refused.status()).toBe(401)
  // Give a second receipt time to appear if the repeat were wrongly settled.
  const repeats = paymentsCard(aisha).getByRole('listitem').filter({ hasText: '₦4,500,000.00' })
  const counted: number[] = []
  await expect(async () => {
    await aisha.goto(`/sales/subscriptions/${other}`)
    await expect(repeats.first()).toBeVisible({ timeout: 2_000 })
    counted.push(await repeats.count())
    expect(counted.length).toBeGreaterThanOrEqual(3)
  }).toPass({ timeout: 20_000, intervals: [1_000] })
  expect(counted.every((n) => n === 1)).toBe(true)

  // 4. An account Vento doesn't know, and Bisi, whose only sale was cancelled: the queue.
  await paid(request, money, transfer({ customerCode: 'CUS_000000000001' }, '150,000'))
  await paid(request, money, transfer(buyerOf(money, 'Bisi Lawal'), '500,000'))
  await expect(async () => {
    await aisha.goto('/finance/receipts')
    await expect(unmatchedLink(aisha, 2)).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  await unmatchedLink(aisha, 2).click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Unmatched money in' })).toBeVisible()
  await expect(aisha.getByText('2 payments · ₦650,000.00')).toBeVisible()
  // Table rows on a computer, cards on a phone.
  const rows = aisha.getByRole('row').or(aisha.getByRole('listitem'))
  await expect(rows.filter({ hasText: 'Unknown account' })).toHaveCount(1)
  await expect(rows.filter({ hasText: 'No open sale' })).toHaveCount(1)
  await fits(aisha)

  // 5. Adaeze pays ₦50,000 by card from the link Aisha copies for her.
  await aisha.goto(`/sales/subscriptions/${adaeze.saleId}`)
  await paymentsCard(aisha).getByRole('button', { name: 'Copy payment link' }).click()
  await expect(toast(aisha, 'Payment link copied')).toBeVisible()
  const url = await clipboard(aisha)
  expect(url).toMatch(/\/pay\/[A-Za-z0-9_-]+$/)
  const buyer = await asBuyer(browser, url)
  const pay = buyer.page
  await expect(
    pay.getByRole('heading', { level: 1, name: 'Pay Victoria Gardens Dev. Ltd' }),
  ).toBeVisible()
  await expect(pay.getByText('Adaeze')).toHaveCount(0)
  // The payment page (B2): the card is under Other ways to pay, after the bank account.
  await pay.getByText('Other ways to pay').click()
  await pay.getByLabel('Amount to pay (₦)').fill('50000')
  await pay.getByRole('button', { name: 'Pay ₦50,000.00' }).click()
  await expect(pay.getByRole('heading', { name: 'Test checkout' })).toBeVisible()
  await pay.getByRole('button', { name: 'Pay' }).click()
  await expect(pay.getByRole('heading', { level: 1, name: 'Payment received' })).toBeVisible()
  await expect(
    pay.getByText(/^Receipt RCT-\d{4} is on its way to a•••@example\.com\./),
  ).toBeVisible()
  await buyer.close()
  const byCard = await receiptOnSale(aisha, adaeze.saleId, '₦50,000.00')
  // The callback and the webhook settled one reference: one receipt.
  await expect(
    paymentsCard(aisha).getByRole('listitem').filter({ hasText: '₦50,000.00' }),
  ).toHaveCount(1)
  await paymentsCard(aisha).getByRole('link', { name: byCard }).click()
  await expect(fact(aisha, 'Channel')).toHaveText('Card')

  // 6. "I paid but no receipt": the transfer arrived but wasn't processed; Check finds it.
  state(fixture, 'waiting', 'Adaeze Okonkwo', '100000000')
  await aisha.goto(`/sales/subscriptions/${adaeze.saleId}`)
  await aisha.getByRole('button', { name: 'More for Pay by transfer' }).click()
  await aisha.getByRole('menuitem', { name: 'Check for a missed transfer' }).click()
  const sheet = aisha.getByRole('dialog', { name: 'Check for a missed transfer' })
  await sheet.getByRole('button', { name: 'Ask Paystack' }).click()
  await expect(sheet.getByText(/^Found it: RCT-\d{4} recorded\.$/)).toBeVisible()
  await sheet.getByRole('contentinfo').getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toBeHidden()
  await expect(
    paymentsCard(aisha).getByRole('listitem').filter({ hasText: '₦1,000,000.00' }),
  ).toHaveCount(1)

  // 7. Paystack didn't answer for two of Funke's transfers: Try again checks them now.
  const funke = buyerOf(money, 'Funke Adeyemi')
  state(fixture, 'stuck', 'Funke Adeyemi', '5000000', '2')
  await openIntegrations(aisha)
  const vg = card(aisha, fixture.entities.victoria.name)
  await expect(vg.getByText("2 payments couldn't be checked with Paystack")).toBeVisible()
  await vg.getByRole('button', { name: 'Try again' }).click()
  await expect(toast(aisha, 'Checking 2 payments with Paystack again')).toBeVisible()
  await expect(async () => {
    await openIntegrations(aisha)
    await expect(vg.getByText(/^Last receipt/)).toBeVisible({ timeout: 2_000 })
    await expect(vg.getByText("couldn't be checked with Paystack")).toHaveCount(0)
  }).toPass({ timeout: 20_000 })
  await receiptOnSale(aisha, funke.saleId, '₦50,000.00')
  await expect(
    paymentsCard(aisha).getByRole('listitem').filter({ hasText: '₦50,000.00' }),
  ).toHaveCount(2)
})
