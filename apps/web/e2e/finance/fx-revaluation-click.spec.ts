import type { Page } from '@playwright/test'
import { phone } from '../support/allocation-click'
import { command, commandOptions } from '../support/chart'
import { addRate, FX, openFx } from '../support/fx-rates'
import {
  balance,
  expect,
  OCTOBER,
  openRevaluation,
  postButton,
  postSheet,
  REVALUATION,
  runSheet,
  test,
  toastOf,
} from '../support/fx-revaluation'
import { failing } from '../support/ledger-views'
import { checked } from '../support/manual-journal'

// Every button on the revaluation page (Finance slice 7 plan §7, §9): the Revalue card on FX
// rates, Try again, the confirmation from the address with Cancel and Escape, figures that move
// while it's open (revaluation_changed, then Look again), Change rate, the same run posted from
// two tabs (nothing_to_revalue), See inputs, Open JE, Bank accounts' revalued wording, ⌘K's
// Revalue foreign balances, and the Accounting viewer who only reads. 1280 px and 375 px.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const CHANGED = 'The balances changed since you looked. Check the figures and post again.'

/** The value of the GBP Change option whose words contain `day`. */
async function rateOption(page: Page, day: string) {
  const select = page.getByLabel('Change the GBP rate')
  const value = await select.locator('option', { hasText: day }).getAttribute('value')
  if (!value) throw new Error(`No GBP rate option for ${day}`)
  return value
}

test('Aisha clicks every button: refusals, a run that moved, two tabs, the run’s inputs', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('finance')
  const isPhone = phone(test.info())
  const parkview = fixture.companies.parkview

  // FX rates for Parkview: the Revalue card opens the oldest month-end not revalued.
  await openFx(page, `entity=${parkview.id}`)
  const card = page.getByRole('region', { name: 'Month-end revaluation' })
  await expect(card).toContainText(`${parkview.name} · not revalued yet`)
  await card.getByRole('link', { name: 'Revalue at 31 Oct 2026' }).click()
  await expect(page).toHaveURL(new RegExp(`${REVALUATION}\\?.*on=2026-10-31`))
  await expect(balance(page, isPhone, OCTOBER.bank.account)).toContainText(OCTOBER.bank.new)

  // The balances failing: Try again in place, the date kept.
  const release = await failing(page, 'accounting/fx/revaluation/preview')
  await page.reload()
  await expect(
    page.getByText("The balances couldn't load. Check your connection and try again."),
  ).toBeVisible()
  release()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(balance(page, isPhone, OCTOBER.bank.account)).toContainText(OCTOBER.bank.new)

  // The confirmation from the address; Cancel drops it. Post opens it; Escape returns focus.
  await openRevaluation(page, parkview, '&on=2026-10-31&sheet=post')
  await expect(postSheet(page)).toBeVisible()
  await postSheet(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(postSheet(page)).toBeHidden()
  await expect(page).not.toHaveURL(/sheet=/)
  await postButton(page).click()
  await expect(postSheet(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(postSheet(page)).toBeHidden()
  await expect(postButton(page)).toBeFocused()

  // A newer CBN rate lands in another tab while the confirmation is open: refused, Look again.
  await postButton(page).click()
  // A second tab in the same session (a second two-step sign-in would reuse the code).
  const other = await page.context().newPage()
  await other.setViewportSize(page.viewportSize() ?? { width: 1280, height: 800 })
  await openFx(other, `entity=${parkview.id}`)
  await addRate(other, { currency: 'GBP', source: 'CBN', rate: '1980', date: '2026-10-31' })
  await postSheet(page).getByRole('button', { name: OCTOBER.post }).click()
  await expect(postSheet(page).getByText(CHANGED)).toBeVisible()
  await expect(postSheet(page).getByRole('button', { name: OCTOBER.post })).toHaveCount(0)
  await checked(page)
  await postSheet(page).getByRole('button', { name: 'Look again' }).click()
  await expect(postSheet(page)).toBeHidden()
  await expect(page.getByRole('main').getByText(CHANGED)).toBeVisible()
  const rates = page.getByRole('list', { name: 'Closing rates' })
  await expect(rates).toContainText('CBN · 31 Oct 2026')
  await expect(balance(page, isPhone, OCTOBER.bank.account)).toContainText('₦49,896,000.00')

  // Change: the picked rate goes in the address and the figures follow; back again.
  await page.getByLabel('Change the GBP rate').selectOption(await rateOption(page, '30 Oct'))
  await expect(page).toHaveURL(/gbp=/)
  await expect(rates).toContainText(OCTOBER.label)
  await expect(page.getByRole('main').getByText(CHANGED)).toHaveCount(0)
  await expect(balance(page, isPhone, OCTOBER.bank.account)).toContainText(OCTOBER.bank.new)
  await page.getByLabel('Change the GBP rate').selectOption(await rateOption(page, '31 Oct'))
  await expect(rates).toContainText('CBN · 31 Oct 2026')

  // The same run from two tabs: the first posts, the second is told nothing is left to move.
  await postButton(page).click()
  await openRevaluation(other, parkview, '&on=2026-10-31')
  await postButton(other).click()
  await postSheet(other)
    .getByRole('button', { name: /^Post ₦[\d,.]+ revaluation$/ })
    .click()
  await expect(toastOf(other, /^Revaluation at 31 Oct 2026 posted · JE-\d{4}/)).toBeVisible()
  await postSheet(page)
    .getByRole('button', { name: /^Post ₦[\d,.]+ revaluation$/ })
    .click()
  await expect(
    postSheet(page).getByText(/^Nothing to revalue\. Every foreign balance is already at/),
  ).toBeVisible()
  await postSheet(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(postSheet(page)).toBeHidden()

  // The run: See inputs shows what it was worked out from; Open JE goes to the entry.
  await page.reload()
  const runs = page.getByRole('list', { name: 'Posted runs' })
  await expect(runs.getByRole('listitem')).toHaveCount(1)
  await expect(runs).toContainText('This date')
  await runs.getByRole('button', { name: /^See inputs for JE-\d{4}$/ }).click()
  const inputs = runSheet(page)
  await expect(inputs).toContainText(parkview.name)
  await expect(inputs).toContainText('CBN · 31 Oct 2026')
  await checked(page)
  await inputs.getByRole('button', { name: 'Done' }).click()
  await expect(inputs).toBeHidden()
  await runs.getByRole('link', { name: /^Open JE-\d{4}$/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: /^JE-\d{4} · / })).toBeVisible()

  // Bank accounts: the pound account's naira is now at the run's rate.
  await page.goto('/finance/bank-accounts')
  await expect(page.getByText('₦49,896,000.00 at the 31 Oct 2026 rate').first()).toBeVisible()

  // ⌘K: Revalue foreign balances keeps the company.
  await openFx(page, `entity=${parkview.id}`)
  await command(page, 'Revalue foreign balances')
  await expect(page).toHaveURL(new RegExp(`${REVALUATION}\\?entity=${parkview.id}`))
  await expect(page.getByRole('heading', { level: 1, name: 'Revaluation' })).toBeVisible()
  await expect(
    page.getByText(/^Last revalued 31 Oct 2026 · JE-\d{4} by Aisha Bello$/),
  ).toBeVisible()
  // Searching the page's name finds it too (it has no place in the Accounting tabs).
  await expect(await commandOptions(page, 'Revaluation')).toContainText([
    'Go to FX rates',
    'Revalue foreign balances',
  ])
  await page.keyboard.press('Escape')

  // Every company: the card asks for one; its link opens the page's own company pick.
  await openFx(page)
  const all = page.getByRole('region', { name: 'Month-end revaluation' })
  await expect(all).toContainText('Pick a company to revalue its balances.')
  await all.getByRole('link', { name: 'Pick a company' }).click()
  await expect(page.getByText('Pick a company to revalue its foreign balances.')).toBeVisible()
  await checked(page)
})

test('Kemi (Accounting view) reads the figures and the runs, and can start nothing', async ({
  signIn,
  fixture,
}) => {
  const kemi = await signIn('reader')
  const isPhone = phone(test.info())
  const parkview = fixture.companies.parkview
  await openRevaluation(kemi, parkview, '&on=2026-10-31')
  await expect(balance(kemi, isPhone, OCTOBER.bank.account)).toContainText(OCTOBER.bank.new)
  await expect(kemi.getByText(OCTOBER.total)).toBeVisible()
  await expect(kemi.getByRole('button', { name: 'Post revaluation' })).toHaveCount(0)

  // November has no rate: said for a reader, with no Add GBP rate and no Post prompt.
  await kemi.getByLabel('Date').selectOption('2026-11-30')
  await expect(kemi.getByText('No GBP closing rate yet. Someone in Finance adds it.')).toBeVisible()
  await expect(kemi.getByText(/^Add the GBP closing rate/)).toHaveCount(0)
  await expect(kemi.getByRole('button', { name: 'Add GBP rate' })).toHaveCount(0)

  // The confirmation from the address isn't opened for her.
  await openRevaluation(kemi, parkview, '&on=2026-10-31&sheet=post')
  await expect(kemi.getByRole('heading', { level: 1, name: 'Revaluation' })).toBeVisible()
  await expect(postSheet(kemi)).toHaveCount(0)
  await expect(kemi).not.toHaveURL(/sheet=/)

  // No Revalue card on FX rates and no ⌘K Revalue.
  await kemi.goto(`${FX}?entity=${parkview.id}`)
  await expect(kemi.getByRole('heading', { level: 1, name: 'FX rates' })).toBeVisible()
  await expect(kemi.getByRole('region', { name: 'Month-end revaluation' })).toHaveCount(0)
  const options = await commandOptions(kemi, 'Revalue')
  await expect(options.filter({ hasText: 'Revalue foreign balances' })).toHaveCount(0)
  await kemi.keyboard.press('Escape')
  await checked(kemi)
})
