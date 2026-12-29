import { phone } from '../support/allocation-click'
import { command, commandOptions, undoOn } from '../support/chart'
import {
  addButton,
  addRate,
  addSheet,
  correctSheet,
  dayText,
  expect,
  FX,
  fillAdd,
  lagosToday,
  menuOf,
  openFx,
  rateRows,
  strip,
  test,
  toastOf,
  withdrawSheet,
} from '../support/fx-rates'
import { failing, pickPeriod } from '../support/ledger-views'
import { checked } from '../support/manual-journal'
import { openSubscription, recordSheetOf } from '../support/receipts'

// FX rates clicked through (Finance slice 7 PR 3, J-FIN-04): Add rate from the header, the empty
// state and the strip, each source, the jump confirm, "already there" → Correct it, Correct,
// Remove with Undo, Withdraw (a rate Record receipt used) and Add the right rate, the chips, the
// period, Show withdrawn, pages, Try again, ⌘K and the nav, view-only and one-company people.
// 1280 px and 375 px, axe in light and dark, no sideways scroll.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const today = lagosToday()
const TODAY = dayText(today)

test('the first rates: the empty state, Add rate from the header and the strip, each source; Back, Cancel, Escape', async ({
  signIn,
}) => {
  const page = await signIn('finance')
  await openFx(page)
  await expect(page.getByText(/^No rates yet\. Add the CBN rate for each currency/)).toBeVisible()
  await expect(strip(page)).toHaveCount(0)
  await checked(page)

  const sheet = addSheet(page)
  for (const dismiss of [
    () => page.goBack(),
    () => sheet.getByRole('button', { name: 'Cancel' }).click(),
    () => page.keyboard.press('Escape'),
    () => sheet.getByRole('button', { name: 'Close' }).click(),
  ]) {
    await addButton(page).click()
    await expect(page).toHaveURL(/sheet=add/)
    await expect(sheet).toBeVisible()
    await dismiss()
    await expect(sheet).toBeHidden()
    await expect(page).toHaveURL(new RegExp(`${FX}$`))
  }

  // From the empty state's own button: CBN is the default; the help says which figure.
  await page.getByRole('main').getByRole('button', { name: 'Add rate' }).last().click()
  await expect(sheet.getByText(/^CBN: for US dollars the NFEM rate/)).toBeVisible()
  await expect(sheet.getByLabel('Date')).toHaveValue(today)
  await checked(page)
  // Nothing typed: asked for in words, the cursor on the rate.
  await sheet.getByRole('button', { name: 'Add rate', exact: true }).click()
  await expect(sheet.getByText('Enter the rate in naira for 1 unit')).toBeVisible()
  await fillAdd(page, { currency: 'GBP', rate: '1,975' })
  await expect(toastOf(page, `GBP rate for ${TODAY} added`)).toBeVisible()
  await expect(sheet).toBeHidden()
  const gbp = strip(page).getByRole('listitem').filter({ hasText: 'GBP' })
  await expect(gbp).toContainText('₦1,975.00')
  await expect(gbp).toContainText(`CBN · ${TODAY}`)

  // The strip's Add USD rate opens Add on US dollars.
  const usd = strip(page).getByRole('listitem').filter({ hasText: 'USD' })
  await expect(usd).toContainText('No rate in the last 7 days')
  await usd.getByRole('button', { name: 'Add USD rate' }).click()
  await expect(sheet.getByRole('radio', { name: /^USD/ })).toBeChecked()
  await fillAdd(page, { source: 'Bank', rate: '1397.25' })
  await expect(toastOf(page, `USD rate for ${TODAY} added`)).toBeVisible()
  await expect(usd).toContainText(`Bank · ${TODAY}`)

  await addRate(page, { currency: 'EUR', source: 'Manual', rate: '1690', note: 'Lagos desk rate' })
  await expect(rateRows(page, phone(test.info()))).toHaveCount(3)
  await expect(page.getByText('Lagos desk rate').first()).toBeVisible()
  // The device remembers the last currency and source.
  await addButton(page).click()
  await expect(sheet.getByRole('radio', { name: /^EUR/ })).toBeChecked()
  await expect(sheet.getByRole('radio', { name: 'Manual', exact: true })).toBeChecked()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await checked(page)
})

test('a rate already there offers Correct it; Correct; a jump asks to confirm; Remove and Undo', async ({
  signIn,
}) => {
  const page = await signIn('finance')
  const isPhone = phone(test.info())
  await openFx(page)
  await addRate(page, { currency: 'GBP', source: 'CBN', rate: '1975' })

  // The CBN rate again: it's there, and Correct it opens that rate, the list narrowed to it.
  const sheet = addSheet(page)
  await addButton(page).click()
  await fillAdd(page, { currency: 'GBP', source: 'CBN', rate: '1980' })
  await expect(
    sheet.getByText(`There's already a CBN GBP rate for ${TODAY}: ₦1,975.00. Correct it instead.`),
  ).toBeVisible()
  await checked(page)
  await sheet.getByRole('button', { name: 'Correct it' }).click()
  const correct = correctSheet(page)
  await expect(correct).toHaveAccessibleName(`Correct the CBN GBP rate for ${TODAY}`)
  for (const part of [/sheet=correct/, /rate=/, /currency=GBP/, new RegExp(`from=${today}`)]) {
    await expect(page).toHaveURL(part)
  }
  const rate = correct.getByLabel(/^Rate \(₦ per 1/)
  // What was typed in Add comes with it.
  await expect(rate).toHaveValue('1980')
  // The narrowed list dims while it loads: check once it's in.
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
  await checked(page)
  await rate.fill('1976')
  await correct.getByRole('button', { name: 'Save rate' }).click()
  await expect(toastOf(page, `CBN GBP rate for ${TODAY} corrected`)).toBeVisible()
  await expect(correct).toBeHidden()
  // Closing goes Back past Add: the list as it was before.
  await expect(page).toHaveURL(new RegExp(`${FX}$`))
  await expect(rateRows(page, isPhone).filter({ hasText: '₦1,976.00' })).toHaveCount(1)

  // Correct again, then Cancel with a change asks first.
  await menuOf(page, `CBN GBP ${TODAY}`).click()
  await page.getByRole('menuitem', { name: 'Correct' }).click()
  await rate.fill('1977')
  await correct.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(correct).toBeHidden()

  // Ten times the last GBP rate, from the bank: amber, and Add anyway sends it.
  await addButton(page).click()
  await fillAdd(page, { currency: 'GBP', source: 'Bank', rate: '19760' })
  await expect(
    sheet.getByText(
      `₦19,760.00 is 900% above the last GBP rate, ₦1,976.00 on ${TODAY}. Add it anyway?`,
    ),
  ).toBeVisible()
  await checked(page)
  await sheet.getByRole('button', { name: 'Add anyway' }).click()
  await expect(toastOf(page, `GBP rate for ${TODAY} added`)).toBeVisible()

  // Remove the bank's typo at once, then Undo puts it back.
  const typo = rateRows(page, isPhone).filter({ hasText: '₦19,760.00' })
  await menuOf(page, `Bank GBP ${TODAY}`).click()
  await page.getByRole('menuitem', { name: 'Remove' }).click()
  await expect(toastOf(page, `Bank GBP rate for ${TODAY} removed`)).toBeVisible()
  await expect(typo).toHaveCount(0)
  await undoOn(page, `Bank GBP rate for ${TODAY} removed`).click()
  await expect(toastOf(page, `Bank GBP rate for ${TODAY} added back`)).toBeVisible()
  await expect(typo).toHaveCount(1)
  // And for good.
  await menuOf(page, `Bank GBP ${TODAY}`).click()
  await page.getByRole('menuitem', { name: 'Remove' }).click()
  await expect(typo).toHaveCount(0)
  await checked(page)
})

test('Record receipt offers the CBN rate, says Edited and how far off; a used rate is only withdrawn', async ({
  signIn,
}) => {
  const page = await signIn('finance')
  const isPhone = phone(test.info())
  await openFx(page)
  await addRate(page, { currency: 'GBP', source: 'CBN', rate: '1975' })

  // Chidi's pound deposit: the CBN rate is offered; an edit is shown, never refused.
  await openSubscription(page, 'Chidi Eze')
  await page.getByRole('button', { name: 'Record receipt' }).click()
  const rec = recordSheetOf(page)
  await rec.getByLabel('Amount').fill('12600')
  await expect(rec.getByText('₦1,975/£')).toBeVisible()
  await expect(rec.getByText(`CBN · ${TODAY}`)).toBeVisible()
  await rec.getByRole('button', { name: 'Edit the exchange rate' }).click()
  await expect(rec.getByText('Edited')).toHaveCount(0)
  await rec.getByLabel(/^FX rate/).fill('2016.50')
  await expect(rec.getByText('Edited')).toBeVisible()
  await expect(rec.getByText('differs from CBN by 2.1%')).toBeVisible()
  await checked(page)
  await rec.getByRole('button', { name: 'Use CBN rate' }).click()
  await expect(rec.getByText('Edited')).toHaveCount(0)
  await rec.getByRole('radio', { name: 'Foreign transfer' }).click()
  await rec.getByLabel('Reference').fill('SWIFT-CE-12600')
  await rec.getByRole('button', { name: 'Record £12,600.00 (≈ ₦24,885,000) receipt' }).click()
  await expect(toastOf(page, /RCT-\d{4} · .+ recorded/)).toBeVisible()

  // Back on FX rates: used, so only Withdraw.
  await openFx(page)
  const row = rateRows(page, isPhone).filter({ hasText: '₦1,975.00' })
  await expect(row).toContainText('Used')
  await expect(row).toContainText(/by RCT-\d{4}/)
  await menuOf(page, `CBN GBP ${TODAY}`).click()
  await expect(page.getByRole('menuitem')).toHaveText(['Withdraw'])
  await page.getByRole('menuitem', { name: 'Withdraw' }).click()
  const sheet = withdrawSheet(page)
  await expect(sheet).toHaveAccessibleName(`Withdraw the CBN GBP rate for ${TODAY}?`)
  await expect(sheet).toContainText(/RCT-\d{4} used it\. It keeps ₦1,975\.00\./)
  await sheet.getByRole('button', { name: 'Withdraw rate' }).click()
  await expect(sheet.getByText('Say why the rate is withdrawn')).toBeVisible()
  await checked(page)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()

  await menuOf(page, `CBN GBP ${TODAY}`).click()
  await page.getByRole('menuitem', { name: 'Withdraw' }).click()
  await sheet.getByLabel('Reason').fill('Typed 1,975 for 1,957')
  await sheet.getByRole('button', { name: 'Withdraw rate' }).click()
  await expect(toastOf(page, `CBN GBP rate for ${TODAY} withdrawn`)).toBeVisible()
  await expect(row).toHaveCount(0)

  // Add the right rate: the same currency, day and source, filled in.
  await page
    .getByRole('region', { name: /^Notifications/ })
    .getByRole('button', { name: 'Add the right rate' })
    .click()
  const add = addSheet(page)
  await expect(add.getByRole('radio', { name: /^GBP/ })).toBeChecked()
  await expect(add.getByRole('radio', { name: 'CBN', exact: true })).toBeChecked()
  await expect(add.getByLabel('Date')).toHaveValue(today)
  await fillAdd(page, { rate: '1957' })
  await expect(toastOf(page, `GBP rate for ${TODAY} added`)).toBeVisible()
  await expect(rateRows(page, isPhone).filter({ hasText: '₦1,957.00' })).toContainText(
    'Not used yet',
  )

  // Show withdrawn: kept, struck through, with who and why, and nothing to do to it.
  await page.getByText('Show withdrawn').click()
  await expect(page).toHaveURL(/withdrawn=true/)
  await expect(row).toContainText('Withdrawn')
  await expect(row).toContainText('Typed 1,975 for 1,957')
  await expect(row.locator('s')).toHaveText('₦1,975.00')
  await expect(row.getByRole('button', { name: /^Actions for / })).toHaveCount(0)
  await checked(page)
})

test.describe('with many rates', () => {
  test.use({ many: true })

  test('the chips, the period, pages, Clear filters, and Try again', async ({ signIn }) => {
    const page = await signIn('finance')
    const isPhone = phone(test.info())
    await openFx(page)
    const pages = page.getByRole('navigation', { name: 'Pages' })
    await expect(pages).toContainText('1–50 of 55')
    await pages.getByRole('button', { name: 'Next' }).click()
    await expect(page).toHaveURL(/page=2/)
    await expect(pages).toContainText('51–55 of 55')
    await expect(rateRows(page, isPhone)).toHaveCount(5)
    await pages.getByRole('button', { name: 'Previous' }).click()
    await expect(pages).toContainText('1–50 of 55')
    await checked(page)

    const chips = page.getByRole('group', { name: 'Currency' })
    await chips.getByRole('button', { name: 'USD' }).click()
    await expect(page).toHaveURL(/currency=USD/)
    await expect(page.getByText('No rates match these filters.')).toBeVisible()
    await page.getByRole('button', { name: 'Clear filters' }).first().click()
    await expect(page).not.toHaveURL(/currency=/)
    await chips.getByRole('button', { name: 'EUR' }).click()
    await expect(chips.getByRole('button', { name: 'EUR' })).toHaveAttribute('aria-pressed', 'true')
    await expect(pages).toContainText('1–50 of 55')
    // Clear filters beside the switch, once the list is narrowed.
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(chips.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')

    // This month has none of the old rates.
    await pickPeriod(page, 'This month')
    await expect(page).toHaveURL(/from=.*to=/)
    await expect(page.getByText('No rates match these filters.')).toBeVisible()
    await pickPeriod(page, 'All dates')
    await expect(pages).toContainText('1–50 of 55')

    // The list failing once: Try again in place.
    const release = await failing(page, 'accounting/fx/rates/list')
    await page.reload()
    await expect(
      page.getByText("FX rates couldn't load. Check your connection and try again."),
    ).toBeVisible()
    release()
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(pages).toContainText('1–50 of 55')
  })

  test('Kemi (Accounting view) only reads; Ifeanyi (one company) adds but never changes', async ({
    signIn,
  }) => {
    const kemi = await signIn('reader')
    await openFx(kemi)
    await expect(kemi.getByRole('navigation', { name: 'Pages' })).toContainText('of 55')
    await expect(kemi.getByRole('button', { name: 'Add rate' })).toHaveCount(0)
    await expect(kemi.getByRole('button', { name: /^Actions for / })).toHaveCount(0)
    const options = await commandOptions(kemi, 'FX rate')
    await expect(options.filter({ hasText: 'Go to FX rates' })).toHaveCount(1)
    await expect(options.filter({ hasText: 'Add FX rate' })).toHaveCount(0)
    await kemi.keyboard.press('Escape')
    // A link to a sheet they can't use is tidied away.
    await openFx(kemi, 'sheet=add')
    await expect(kemi).toHaveURL(new RegExp(`${FX}$`))
    await expect(addSheet(kemi)).toHaveCount(0)

    const ifeanyi = await signIn('oneCompany')
    await openFx(ifeanyi)
    await expect(addButton(ifeanyi)).toBeVisible()
    await expect(ifeanyi.getByRole('button', { name: /^Actions for / })).toHaveCount(0)
    await addRate(ifeanyi, { currency: 'USD', source: 'CBN', rate: '1397.25' })
    await expect(toastOf(ifeanyi, `USD rate for ${TODAY} added`)).toBeVisible()
    await expect(ifeanyi.getByRole('button', { name: /^Actions for / })).toHaveCount(0)
  })
})

test('⌘K Go to FX rates and Add FX rate, and the Accounting nav', async ({ signIn }) => {
  const page = await signIn('finance')
  const isPhone = phone(test.info())
  await page.goto('/finance')
  await command(page, 'Go to FX rates')
  await expect(page).toHaveURL(new RegExp(`${FX}(\\?|$)`))
  await expect(page.getByRole('heading', { level: 1, name: 'FX rates' })).toBeVisible()
  await command(page, 'Add FX rate')
  await expect(addSheet(page)).toBeVisible()
  await page.goBack()
  await expect(addSheet(page)).toBeHidden()
  await expect(page.getByRole('heading', { level: 1, name: 'FX rates' })).toBeVisible()

  // From anywhere else, Add FX rate lands on the list with the sheet open.
  await page.goto('/finance')
  await command(page, 'Add FX rate')
  await expect(addSheet(page)).toBeVisible()
  await page.keyboard.press('Escape')

  if (isPhone) {
    await page.goto('/finance/accounting')
    await page.getByRole('link', { name: /^FX rates/ }).click()
  } else {
    await page.goto('/finance/accounting/trial-balance')
    await page
      .getByRole('navigation', { name: 'Accounting' })
      .getByRole('link', { name: 'FX rates' })
      .click()
  }
  await expect(page.getByRole('heading', { level: 1, name: 'FX rates' })).toBeVisible()
  await checked(page)
})
