import type { Page } from '@playwright/test'
import { phone } from '../support/allocation-click'
import { command } from '../support/chart'
import {
  addButton,
  addSheet,
  correctSheet,
  dayText,
  expect,
  FX,
  type FxFixture,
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
import { checked } from '../support/manual-journal'
import { sql } from '../support/sql'

// FX rates, what the click-through leaves out (Finance slice 7 PR 3): only withdrawn rates left,
// Back and Forward through pages and filters, two people on one rate, a date the server calls the
// future, keyboard and focus, a dirty sheet and Back, and another organization's rate.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const today = lagosToday()
const TODAY = dayText(today)

/** A rate put straight into the list, as entered by Aisha; `withdrawn` with a reason. */
function seedRate(
  fixture: FxFixture,
  rate: string,
  options: { currency?: string; daysAgo?: number; withdrawn?: boolean } = {},
) {
  const [row] = sql<{ id: string }>(
    `insert into fx_rates (organization_id, currency, rate_date, rate, source, entered_by_user_id,
       withdrawn_at, withdrawn_by_user_id, withdraw_reason)
     select $1, $2, (now() at time zone 'Africa/Lagos')::date - $3::int, $4, 'cbn_official', u.id,
       case when $5::boolean then now() end, case when $5::boolean then u.id end,
       case when $5::boolean then 'Typed wrong' end
     from users u where u.email = $6 returning id`,
    [
      fixture.organizationId,
      options.currency ?? 'GBP',
      options.daysAgo ?? 0,
      rate,
      options.withdrawn ?? false,
      fixture.members.finance.email,
    ],
  )
  if (!row) throw new Error('no rate seeded')
  return row.id
}

const openMenuItem = async (page: Page, target: string, item: string) => {
  await menuOf(page, target).click()
  await page.getByRole('menuitem', { name: item }).click()
}

test('when the only rates are withdrawn, Show withdrawn can still reach them', async ({
  signIn,
  fixture,
}) => {
  seedRate(fixture, '1975', { withdrawn: true })
  const page = await signIn('finance')
  await openFx(page)
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
  await expect(page.getByRole('switch', { name: 'Show withdrawn' })).toBeVisible()
})

test.describe('with many rates', () => {
  test.use({ many: true })

  test('Back and Forward walk the pages; a reload and a page past the end are kept honest', async ({
    signIn,
  }) => {
    const page = await signIn('finance')
    const isPhone = phone(test.info())
    await openFx(page)
    const pages = page.getByRole('navigation', { name: 'Pages' })
    await pages.getByRole('button', { name: 'Next' }).click()
    await expect(pages).toContainText('51–55 of 55')
    await page.goBack()
    await expect(page).not.toHaveURL(/page=/)
    await expect(pages).toContainText('1–50 of 55')
    await page.goForward()
    await expect(page).toHaveURL(/page=2/)
    await expect(rateRows(page, isPhone)).toHaveCount(5)
    await page.reload()
    await expect(pages).toContainText('51–55 of 55')

    // A filter starts again at page 1.
    await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'EUR' }).click()
    await expect(page).not.toHaveURL(/page=/)
    await expect(pages).toContainText('1–50 of 55')

    await openFx(page, 'page=99')
    await expect(page).not.toHaveURL(/page=99/)
    await expect(rateRows(page, isPhone).first()).toBeVisible()
  })

  test('Clear filters never flashes “No rates yet” while the list reads again', async ({
    signIn,
  }) => {
    const page = await signIn('finance')
    await openFx(page, 'currency=USD')
    await expect(page.getByText('No rates match these filters.')).toBeVisible()
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/rpc/accounting/fx/rates/list', async (route) => {
      await held
      await route.continue()
    })
    await page.getByRole('button', { name: 'Clear filters' }).first().click()
    await expect(page).not.toHaveURL(/currency=/)
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(1)
    await expect(page.getByText(/^No rates yet\./)).toHaveCount(0)
    release()
  })
})

test('two people on one rate: a change, then a withdrawal, under an open sheet', async ({
  signIn,
  fixture,
}) => {
  const id = seedRate(fixture, '1975')
  const page = await signIn('finance')
  await openFx(page)
  await openMenuItem(page, `CBN GBP ${TODAY}`, 'Correct')
  const sheet = correctSheet(page)
  const rate = sheet.getByLabel(/^Rate \(₦ per 1/)
  await rate.fill('1957')
  // Someone else saves ₦1,980 first.
  sql('update fx_rates set rate = 1980, version = version + 1 where id = $1', [id])
  const read = page.waitForResponse(/accounting\/fx\/rates\/list/)
  await sheet.getByRole('button', { name: 'Save rate' }).click()
  await read
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
  await expect(rate).toHaveValue('1957')
  await expect
    .soft(sheet.getByText('Someone changed this rate. Check it and try again.'))
    .toBeVisible()

  // Then it's withdrawn: said in words, Save off, what was typed still there.
  sql(
    `update fx_rates set withdrawn_at = now(), withdrawn_by_user_id = entered_by_user_id,
       withdraw_reason = 'Wrong', version = version + 1 where id = $1`,
    [id],
  )
  await sheet.getByRole('button', { name: 'Save rate' }).click()
  await expect(
    sheet.getByText(`This rate was withdrawn on ${TODAY}. Add the right rate instead.`),
  ).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Save rate' })).toBeDisabled()
  await expect(rate).toHaveValue('1957')
  await checked(page)
})

test('a date the server calls the future is said at the date', async ({ signIn }) => {
  const page = await signIn('finance')
  // The device's clock is a day ahead of Lagos, as it is just before midnight elsewhere.
  await page.clock.setFixedTime(new Date(Date.now() + 26 * 3_600_000))
  await openFx(page)
  await addButton(page).click()
  await fillAdd(page, { currency: 'GBP', rate: '1975' })
  const sheet = addSheet(page)
  await expect(sheet.getByText("Rates can't be dated after today.")).toBeVisible()
  await expect(sheet.getByLabel('Date')).toHaveAttribute('aria-invalid', 'true')
  await expect(sheet.getByLabel('Date')).toBeFocused()
})

test('keyboard: focus into each sheet and back to what opened it; Back asks before losing typing', async ({
  signIn,
  fixture,
}) => {
  seedRate(fixture, '1975')
  const page = await signIn('finance')
  const isPhone = phone(test.info())
  await openFx(page)

  const add = addButton(page)
  await add.focus()
  await page.keyboard.press('Enter')
  const rate = addSheet(page).getByLabel(/^Rate \(₦ per 1/)
  await expect(addSheet(page)).toBeVisible()
  if (!isPhone) await expect(rate).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(addSheet(page)).toBeHidden()
  await expect.soft(add).toBeFocused()

  const menu = menuOf(page, `CBN GBP ${TODAY}`)
  await menu.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Correct' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(correctSheet(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(correctSheet(page)).toBeHidden()
  await expect.soft(menu).toBeFocused()

  await add.click()
  await rate.fill('1900')
  await page.goBack()
  await expect(page.getByRole('button', { name: 'Keep editing' })).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(rate).toHaveValue('1900')
  await expect(page).toHaveURL(/sheet=add/)
})

test('⌘K Add FX rate over a filtered list keeps the filter; Back closes the sheet only', async ({
  signIn,
  fixture,
}) => {
  seedRate(fixture, '1975')
  const page = await signIn('finance')
  await openFx(page, 'currency=GBP')
  await command(page, 'Add FX rate')
  await expect(addSheet(page)).toBeVisible()
  await expect(page).toHaveURL(/currency=GBP/)
  await page.goBack()
  await expect(addSheet(page)).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`${FX}\\?currency=GBP$`))
})

test('another organization’s rate is never listed, offered or openable', async ({
  signIn,
  fixture,
}) => {
  const { runFixture } = await import('../support/fixtures')
  const other = runFixture<FxFixture>('fx-rates')
  const foreign = seedRate(other, '4321')
  seedRate(fixture, '1975')
  const page = await signIn('finance')
  await openFx(page)
  await expect(strip(page)).toContainText('₦1,975.00')
  await expect(page.getByText('₦4,321.00')).toHaveCount(0)
  for (const sheet of ['correct', 'withdraw']) {
    await openFx(page, `sheet=${sheet}&rate=${foreign}`)
    await expect(page).toHaveURL(new RegExp(`${FX}$`))
    await expect(correctSheet(page)).toHaveCount(0)
    await expect(withdrawSheet(page)).toHaveCount(0)
  }
  await expect(toastOf(page, /4,321/)).toHaveCount(0)
})
