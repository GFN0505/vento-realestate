import type { Page } from '@playwright/test'
import { expectNoSeriousViolations, signInToConsole } from '../support/console'
import { createSuperAdminFixture } from '../support/fixtures'
import { card, clipboard, expect, fits, openIntegrations, test } from '../support/paystack'
import { asBuyer, buyerOf, connectVictoria, paymentsCard } from '../support/paystack-money'

// Three ways to get paid B6 (plan §9a): a super-admin pauses Paystack for one company from the
// console; Finance's Paystack card says Vento Real Estate paused it, the payment page offers only
// the bank account (a Pay pressed on a page drawn before the pause is refused in plain words,
// nothing charged), and turning it back on brings the card back. Each run pauses only its own
// fixture organization's company, so desktop and mobile run side by side; the everyone switch is
// covered by the API tests (turning it off here would stop every parallel Paystack spec).

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const VICTORIA = 'Victoria Gardens Dev. Ltd'
const WORDS = 'Card payments are off for now. Pay by bank transfer.'

const sheet = (page: Page) => page.getByRole('dialog').first()
/** This run's company in Companies paused, by its reason (other runs pause their own). */
const stopRow = (page: Page, reason: string) =>
  page.getByTestId('paystack-stop').filter({ hasText: reason })

async function openConsole(page: Page, phone: boolean) {
  if (phone) await page.setViewportSize({ width: 375, height: 812 })
  await signInToConsole(page, createSuperAdminFixture('member'), '/console/payments')
  await expect(page.getByRole('heading', { level: 1, name: 'Paystack on or off' })).toBeVisible()
}

async function pauseVictoria(page: Page, ownerEmail: string, reason: string) {
  await page.getByRole('button', { name: 'Pause a company' }).click()
  await expect(sheet(page)).toContainText('Pause Paystack for a company')
  // Review before picking says what's missing and sends nothing.
  await sheet(page).getByRole('button', { name: 'Review' }).click()
  await expect(sheet(page).getByRole('alert')).toHaveText('Find and pick the organization.')
  await sheet(page).getByLabel('Organization').fill(ownerEmail)
  await sheet(page).getByRole('radio').first().click()
  await sheet(page)
    .getByRole('radio', { name: new RegExp(VICTORIA) })
    .click()
  const words = sheet(page).getByLabel('What the company sees')
  await words.fill(WORDS)
  await sheet(page).getByRole('button', { name: 'Review' }).click()
  const confirm = sheet(page).getByRole('button', { name: 'Pause Paystack' })
  await expect(confirm).toBeDisabled()
  await sheet(page).getByLabel('Reason').fill(reason)
  await confirm.click()
  await expect(sheet(page)).toBeHidden()
}

test('pausing one company from the console: its card says so, its payment page is bank only, and on again', async ({
  page,
  signIn,
  fixture,
  browser,
}, testInfo) => {
  const phone = testInfo.project.name === 'mobile'
  const money = connectVictoria(fixture)
  const adaeze = buyerOf(money, 'Adaeze Okonkwo')
  const reason = `Chargeback review ${testInfo.project.name} ${Date.now().toString(36)}`

  // Finance copies the buyer's payment link; the buyer opens it and gets the card ready.
  const aisha = await signIn('finance')
  await aisha.goto(`/sales/subscriptions/${adaeze.saleId}`)
  await paymentsCard(aisha).getByRole('button', { name: 'Copy payment link' }).click()
  const url = await clipboard(aisha)
  const buyer = await asBuyer(browser, url, { phone })
  const pay = buyer.page
  await pay.getByText('Other ways to pay').click()
  await pay.getByLabel('Amount to pay (₦)').fill('100')

  // The console pauses Victoria Gardens.
  await openConsole(page, phone)
  await pauseVictoria(page, fixture.members.owner.email, reason)
  const row = stopRow(page, reason)
  await expect(row).toContainText(VICTORIA)
  await expect(row).toContainText(WORDS)
  await expect(page.getByRole('button', { name: 'Pause a company' })).toBeVisible()
  if (phone) await fits(page)
  await expectNoSeriousViolations(page)

  // The page drawn before the pause: Pay is refused in plain words, the bank account stays.
  await pay.getByRole('button', { name: 'Pay ₦100.00' }).click()
  await expect(pay.getByText("Card payments aren't available right now")).toBeVisible()
  await expect(pay.getByText('Nothing was charged. Pay into our bank account below.')).toBeVisible()
  await expect(pay.getByRole('button', { name: 'Try card again' })).toHaveCount(0)
  // Drawn again, it's the bank account only.
  await pay.goto(url)
  await expect(
    pay.getByRole('heading', { level: 2, name: /^Pay into (our|one of our) bank account/ }),
  ).toBeVisible()
  await expect(pay.getByText('Other ways to pay')).toHaveCount(0)
  await expect(pay.getByLabel('Amount to pay (₦)')).toHaveCount(0)
  if (phone) await fits(pay)

  // Staff still see Adaeze's own account on her sale, marked as paused (coordinator decision 4,
  // 1 Jan 2027): it still takes transfers at Paystack, but no buyer-facing document prints it.
  await aisha.reload()
  await expect(aisha.getByText(adaeze.accountNumber)).toBeVisible()
  await expect(
    aisha.getByText('Paused by Vento Real Estate — not on letters or the payment page'),
  ).toBeVisible()

  // Finance's Paystack card says who paused it, in the words the company was given.
  await openIntegrations(aisha)
  const victoria = card(aisha, VICTORIA)
  await expect(victoria.getByText('Paused by Vento Real Estate')).toBeVisible()
  await expect(victoria).toContainText(WORDS)
  await expect(victoria).toContainText('bank transfers keep working')

  // On again: the card is offered again.
  await row.getByRole('button', { name: `Turn back on for ${VICTORIA}` }).click()
  await sheet(page).getByRole('button', { name: 'Review' }).click()
  await sheet(page).getByLabel('Reason').fill('Review closed')
  await sheet(page).getByRole('button', { name: 'Turn Paystack back on' }).click()
  await expect(sheet(page)).toBeHidden()
  await expect(row).toHaveCount(0)
  await pay.goto(url)
  await expect(pay.getByText('Other ways to pay')).toBeVisible()
  await openIntegrations(aisha)
  await expect(card(aisha, VICTORIA).getByText('Paused by Vento Real Estate')).toHaveCount(0)
  await buyer.close()
})

// Staff write these words, and a status-page address is one long unbroken word: it must wrap
// wherever it is shown, not push the screen sideways.
test('a long web address in the company’s words wraps in the console and on its card', async ({
  page,
  signIn,
  fixture,
}, testInfo) => {
  const phone = testInfo.project.name === 'mobile'
  connectVictoria(fixture)
  const reason = `Long words ${testInfo.project.name} ${Date.now().toString(36)}`
  const address = `https://status.example.com/${'paystack'.repeat(18)}`
  await openConsole(page, phone)
  await page.getByRole('button', { name: 'Pause a company' }).click()
  await sheet(page).getByLabel('Organization').fill(fixture.members.owner.email)
  await sheet(page).getByRole('radio').first().click()
  await sheet(page)
    .getByRole('radio', { name: new RegExp(VICTORIA) })
    .click()
  await sheet(page).getByLabel('What the company sees').fill(address)
  await sheet(page).getByRole('button', { name: 'Review' }).click()
  await sheet(page).getByLabel('Reason').fill(reason)
  await sheet(page).getByRole('button', { name: 'Pause Paystack' }).click()
  await expect(sheet(page)).toBeHidden()
  await expect(stopRow(page, reason)).toBeVisible()
  await fits(page)
  const aisha = await signIn('finance')
  await openIntegrations(aisha)
  await expect(card(aisha, VICTORIA)).toContainText(address)
  await fits(aisha)
})

test('the console Payments page has no contrast problems in dark mode', async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
  await openConsole(page, testInfo.project.name === 'mobile')
  await expect(page.getByRole('link', { name: 'See all Paystack activity' })).toBeVisible()
  await expectNoSeriousViolations(page)
})
