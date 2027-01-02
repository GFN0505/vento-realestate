import type { Browser, Page } from '@playwright/test'
import {
  card,
  clipboard,
  expect,
  fits,
  openIntegrations,
  type PaystackFixture,
  state,
  test,
  toast,
} from '../support/paystack'
import {
  asBuyer,
  buyerOf,
  connectVictoria,
  type Money,
  paid,
  paymentsCard,
  transfer,
  unmatchedLink,
} from '../support/paystack-money'
import { runCommand } from '../support/sign-in'

// Every control on Finance slice 12's screens (plan §9 "e2e"): Unmatched money in (⌘K, Home's
// queue item, the Reason filter, pages, a payment's details, Copy reference, the buyer and sale
// links, the phone's sheet, dark mode), the sale page's Copy payment link and Check for a missed
// transfer (asked, then too soon), the Integrations card's payments line, and the public pay
// page (its amount errors, Copy, Cancel at Paystack and Try again, at 375 px and dark). The
// journey itself: paystack-webhook.spec.ts.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

/** "31 Dec 2026" in Lagos, worked out when a test runs (a run can cross midnight). */
const lagosToday = () =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date())

/** The payment's details: beside the list from 1280 px, in a sheet below. */
const details = (page: Page, title: string) =>
  page.getByRole('region', { name: title }).or(page.getByRole('dialog', { name: title }))

/**
 * A payment in the list, by its amount. Since slice 13 the payment beside the list carries
 * **Match and issue receipt ₦…** for Finance, which isn't a payment.
 */
const payment = (page: Page, amount: RegExp) =>
  page.getByRole('button', { name: amount }).filter({ hasNotText: 'Match and issue receipt' })

/** Bisi (no open sale), Yemi (an amount that differs), then 24 transfers to an unknown account. */
async function fillQueue(request: Parameters<typeof paid>[0], money: Money) {
  await paid(
    request,
    money,
    transfer(buyerOf(money, 'Bisi Lawal'), '500,000', { sender: 'BISI LAWAL' }),
  )
  const yemi = buyerOf(money, 'Yemi Alade')
  await paid(
    request,
    money,
    transfer(yemi, '90,000', { signedNaira: '100,000', sender: 'YEMI ALADE' }),
  )
  for (let i = 0; i < 24; i += 1) {
    await paid(
      request,
      money,
      transfer({ customerCode: 'CUS_000000000001' }, '150,000', { narration: `Plot ${i + 1}` }),
    )
  }
}

/** Funke starts paying ₦100 by card; her sale is cancelled before she taps Pay at Paystack. */
async function closedWhilePaying(
  page: Page,
  browser: Browser,
  fixture: PaystackFixture,
  money: Money,
) {
  await page.goto(`/sales/subscriptions/${buyerOf(money, 'Funke Adeyemi').saleId}`)
  await paymentsCard(page).getByRole('button', { name: 'Copy payment link' }).click()
  const buyer = await asBuyer(browser, await clipboard(page))
  // The payment page (B2) leads with the bank account; the card is under Other ways to pay.
  await expect(
    buyer.page.getByRole('heading', { name: /^Pay into (our|one of our) bank account/ }),
  ).toBeVisible()
  await buyer.page.getByText('Other ways to pay').click()
  await buyer.page.getByLabel('Amount to pay (₦)').fill('100')
  await buyer.page.getByRole('button', { name: 'Pay ₦100.00' }).click()
  await expect(buyer.page.getByRole('heading', { name: 'Test checkout' })).toBeVisible()
  state(fixture, 'cancel', 'Funke Adeyemi')
  await buyer.page.getByRole('button', { name: 'Pay' }).click()
  await expect(
    buyer.page.getByRole('heading', { level: 1, name: 'Payment received' }),
  ).toBeVisible()
  await expect(
    buyer.page.getByText(/finance team will be in touch to email your receipt or arrange a refund/),
  ).toBeVisible()
  await buyer.close()
}

async function openUnmatched(page: Page) {
  await expect(async () => {
    await page.goto('/finance/receipts')
    await expect(unmatchedLink(page, 27)).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  // Home's queue item leads to the same place; ⌘K too.
  await page.goto('/')
  const item = page.getByRole('link', {
    name: "Review payments: 27 payments in Unmatched money in · ₦4,190,100.00, Paystack payments we couldn't place for certain, Waiting",
  })
  await expect(item).toBeVisible()
  await runCommand(page, 'Go to Unmatched money in')
  await expect(page).toHaveURL(/\/finance\/unmatched/)
  await expect(page.getByRole('heading', { level: 1, name: 'Unmatched money in' })).toBeVisible()
  await expect(page.getByText('27 payments · ₦4,190,100.00')).toBeVisible()
}

test('Unmatched money in: reasons, pages, a payment, Copy, links, phone and dark', async ({
  signIn,
  fixture,
  request,
  browser,
}) => {
  const today = lagosToday()
  const money = connectVictoria(fixture)
  const page = await signIn('finance')
  await closedWhilePaying(page, browser, fixture, money)
  await fillQueue(request, money)
  await openUnmatched(page)
  const wide = (page.viewportSize()?.width ?? 0) >= 1280
  await fits(page)

  // Oldest first, 25 a page.
  const bisi = payment(page, /₦500,000\.00/)
  await expect(bisi).toBeVisible()
  await page
    .getByRole('navigation', { name: 'Pages' })
    .getByRole('button', { name: 'Next' })
    .click()
  await expect(page).toHaveURL(/page=2/)
  await expect(payment(page, /₦150,000\.00/)).toHaveCount(2)
  await expect(bisi).toHaveCount(0)
  await page
    .getByRole('navigation', { name: 'Pages' })
    .getByRole('button', { name: 'Previous' })
    .click()
  await expect(bisi).toBeVisible()

  // The Reason filter, its empty state and Show all reasons.
  const reason = page.getByLabel('Reason')
  await reason.selectOption({ label: 'No open sale' })
  await expect(page).toHaveURL(/reason=no_open_sale/)
  await expect(payment(page, /₦/)).toHaveCount(1)
  await reason.selectOption({ label: 'Not in naira' })
  await expect(page.getByText('No payments with this reason.')).toBeVisible()
  await page.getByRole('button', { name: 'Show all reasons' }).click()
  await expect(reason).toHaveValue('all')
  await expect(page.getByRole('navigation', { name: 'Pages' })).toBeVisible()

  // Yemi's: Paystack confirmed less than it signed.
  await payment(page, /₦90,000\.00/).click()
  const yemi = details(page, `₦90,000.00 · ${today}`)
  await expect(yemi.getByText('Amount differs')).toBeVisible()
  await expect(yemi.getByRole('region', { name: 'What to do' })).toContainText(
    'Paystack confirmed a different amount from the one asked for',
  )
  if (!wide) await yemi.getByRole('button', { name: 'Close' }).last().click()

  // Bisi's: the reason, what to do, the facts, Copy reference, her page and her sale.
  await bisi.click()
  const item = details(page, `₦500,000.00 · ${today}`)
  await expect(item.getByRole('region', { name: 'What to do' })).toContainText(
    'Bisi Lawal has no open sale in this company to take it.',
  )
  await expect(item.getByText('Paystack · Victoria Gardens Dev. Ltd')).toBeVisible()
  await expect(item.getByText('Transfer to a dedicated account')).toBeVisible()
  if (wide) await expect(page).toHaveURL(/item=/)
  await item.getByRole('button', { name: 'Copy reference' }).click()
  await expect(toast(page, 'Reference copied')).toBeVisible()
  expect(await clipboard(page)).toMatch(/^fake-tr-50000000-CUS_\d+-/)
  await fits(page, wide ? undefined : item)
  await item.getByRole('link', { name: 'Bisi Lawal' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Bisi Lawal' })).toBeVisible()
  await page.goBack()
  await expect(item).toBeVisible()
  if (!wide) {
    await item.getByRole('button', { name: 'Close' }).last().click()
    await expect(item).toBeHidden()
    await expect(bisi).toBeFocused()
  }

  // Funke's card payment: her sale ended while she was at Paystack; the sale's own page.
  await payment(page, /₦100\.00/).click()
  const closed = details(page, `₦100.00 · ${today}`)
  await expect(closed.getByText('Sale closed')).toBeVisible()
  await expect(closed.getByRole('region', { name: 'What to do' })).toContainText(
    // Slice 13 matches it to another sale from here (money-words.ts, the match panel below).
    new RegExp(
      `^SUB-\\d{4} was cancelled on ${today}\\. It's held in suspense until it's matched to another sale\\.$`,
    ),
  )
  await expect(closed.getByText('Card', { exact: true })).toBeVisible()
  await closed.getByRole('link', { name: /^SUB-\d{4}$/ }).click()
  await expect(page).toHaveURL(/\/sales\/subscriptions\//)
  await page.goBack()
  await expect(closed).toBeVisible()
  if (!wide) await closed.getByRole('button', { name: 'Close' }).last().click()

  // Dark: the same page, the theme's tokens, nothing wider than the screen.
  // The theme as the user menu stores it (the menu itself is the shell's spec).
  await page.evaluate(() => localStorage.setItem('vento-theme', 'dark'))
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.getByText('27 payments · ₦4,190,100.00')).toBeVisible()
  await fits(page)
})

test('the sale page: Copy payment link and Check for a missed transfer, asked then too soon', async ({
  signIn,
  fixture,
}) => {
  const today = lagosToday()
  const money = connectVictoria(fixture)
  const yemi = buyerOf(money, 'Yemi Alade')
  const page = await signIn('finance')

  // Integrations: a connected company with no Paystack payments yet.
  await openIntegrations(page)
  await expect(
    card(page, fixture.entities.victoria.name).getByText('No payments yet'),
  ).toBeVisible()

  await page.goto(`/sales/subscriptions/${yemi.saleId}`)
  const payments = paymentsCard(page)
  await expect(payments.getByText('Payment page')).toBeVisible()
  await payments.getByRole('button', { name: 'Copy payment link' }).click()
  await expect(toast(page, 'Payment link copied')).toBeVisible()
  expect(await clipboard(page)).toMatch(/\/pay\/[A-Za-z0-9_-]+$/)
  await fits(page)

  // The day: not in the future, not before the sale.
  const more = page.getByRole('button', { name: 'More for Pay by transfer' })
  await more.click()
  await page.getByRole('menuitem', { name: 'Check for a missed transfer' }).click()
  await expect(page).toHaveURL(/sheet=requery/)
  const sheet = page.getByRole('dialog', { name: 'Check for a missed transfer' })
  const paidOn = sheet.getByLabel('Paid on')
  await expect(paidOn).toHaveValue(
    new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }),
  )
  await fits(page, sheet)
  await paidOn.fill('2099-01-01')
  await sheet.getByRole('button', { name: 'Ask Paystack' }).click()
  await expect(sheet.getByRole('alert')).toHaveText('Pick today or an earlier date.')
  await expect(paidOn).toBeFocused()
  await paidOn.fill('2020-01-01')
  await sheet.getByRole('button', { name: 'Ask Paystack' }).click()
  await expect(sheet.getByRole('alert')).toContainText(/^That date is before SUB-\d{4} was created/)

  // Asked: Paystack is checking; the button waits ten minutes, with the time.
  await paidOn.fill(new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }))
  await sheet.getByRole('button', { name: 'Ask Paystack' }).click()
  await expect(
    sheet.getByText(
      'Paystack is checking. A transfer it finds becomes a receipt within a few minutes.',
    ),
  ).toBeVisible()
  await expect(sheet.getByText(`Asked about ${today}.`)).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Ask Paystack' })).toBeDisabled()
  await sheet.getByRole('contentinfo').getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toBeHidden()
  await expect(more).toBeFocused()

  // A fresh page doesn't know the wait: Paystack's own answer says when to try again.
  await page.reload()
  await page.getByRole('button', { name: 'More for Pay by transfer' }).click()
  await page.getByRole('menuitem', { name: 'Check for a missed transfer' }).click()
  await sheet.getByRole('button', { name: 'Ask Paystack' }).click()
  await expect(
    sheet.getByText(/^Paystack can be asked once every 10 minutes\. Try again at \d\d:\d\d\.$/),
  ).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Ask Paystack' })).toBeDisabled()
  await sheet.getByRole('contentinfo').getByRole('button', { name: 'Cancel' }).click()
  await expect(page).not.toHaveURL(/sheet=requery/)
})

test('the payment page: bank first, Copy, amount errors, Cancel at Paystack and Try again, at 375 px and dark', async ({
  signIn,
  fixture,
  browser,
}) => {
  const money = connectVictoria(fixture)
  const adaeze = buyerOf(money, 'Adaeze Okonkwo')
  const aisha = await signIn('finance')
  await aisha.goto(`/sales/subscriptions/${adaeze.saleId}`)
  await paymentsCard(aisha).getByRole('button', { name: 'Copy payment link' }).click()
  const url = await clipboard(aisha)
  const buyer = await asBuyer(browser, url, { phone: true })
  const pay = buyer.page
  await expect(
    pay.getByRole('heading', { level: 1, name: 'Pay Victoria Gardens Dev. Ltd' }),
  ).toBeVisible()
  await expect(pay.getByText(/^SUB-\d{4} · Unit A-14 · /)).toBeVisible()
  await expect(pay.getByText('Due now').or(pay.getByText(/^Next due /))).toBeVisible()
  await fits(pay)

  // The payment page (B2): the company's bank account first, each value with Copy.
  await expect(
    pay.getByRole('heading', { level: 2, name: /^Pay into (our|one of our) bank account/ }),
  ).toBeVisible()
  await expect(pay.getByText(/^SUB\d{4}[A-Z]$/)).toBeVisible()
  await pay
    .getByRole('button', { name: /^Copy account number/ })
    .first()
    .click()
  // While it reads "Copied", its name says so too.
  await expect(pay.getByRole('button', { name: /^Copied account number/ }).first()).toHaveText(
    'Copied',
  )
  await expect(pay.getByRole('status')).toHaveText('Account number copied')
  // The card is folded under Other ways to pay.
  const amount = pay.getByLabel('Amount to pay (₦)')
  const button = pay.locator('#pay')
  await expect(amount).toBeHidden()
  await pay.getByText('Other ways to pay').click()

  // The button follows the field; each refusal comes back under it, with the field kept.
  await amount.fill('50')
  await expect(button).toHaveText('Pay ₦50.00')
  await button.click()
  await expect(pay.getByRole('alert')).toHaveText('Enter at least ₦100.00.')
  await expect(amount).toHaveValue('50.00')
  await expect(pay).toHaveTitle(/^Error: /)
  await amount.fill('999,999,999')
  await button.click()
  await expect(pay.getByRole('alert')).toHaveText(
    /^That's more than the ₦[\d,]+\.\d\d left on this sale\.$/,
  )
  await amount.fill('two million')
  await expect(button).toHaveText('Pay')
  await button.click()
  await expect(pay.getByRole('alert')).toHaveText(
    'Enter the amount in naira, for example 2,479,167.00.',
  )

  // A refused amount keeps Other ways to pay open, the bank account still above it.
  await expect(pay.locator('details:not(#sent)')).toHaveAttribute('open', '')

  // Cancel at Paystack's checkout: nothing charged, and Try again comes back here.
  await amount.fill('100')
  await button.click()
  await expect(pay.getByRole('heading', { name: 'Test checkout' })).toBeVisible()
  await pay.getByRole('button', { name: 'Cancel' }).click()
  await expect(pay.getByRole('heading', { level: 1, name: 'Payment not completed' })).toBeVisible()
  await expect(pay.getByText('Nothing was charged. You can try again.')).toBeVisible()
  await fits(pay)
  await pay.getByRole('link', { name: 'Try again' }).click()
  await expect(
    pay.getByRole('heading', { level: 1, name: 'Pay Victoria Gardens Dev. Ltd' }),
  ).toBeVisible()
  // Back from Paystack: Other ways to pay open, with the amount tried.
  await expect(amount).toBeVisible()
  await expect(amount).toHaveValue('100.00')

  // Dark: the page follows the phone's setting (its dark rule swaps the colour variables).
  const background = () => pay.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const light = await background()
  await pay.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(background).toBe('rgb(17, 19, 34)')
  expect(light).not.toBe('rgb(17, 19, 34)')
  await fits(pay)
  await buyer.close()
})
