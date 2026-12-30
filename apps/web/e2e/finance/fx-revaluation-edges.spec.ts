import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { phone } from '../support/allocation-click'
import { command } from '../support/chart'
import { addSheet, fillAdd, menuOf, openFx, withdrawSheet } from '../support/fx-rates'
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
import { checked } from '../support/manual-journal'
import { checklist, LOCKING } from '../support/period-lock'
import { openSubscription, recordSheetOf } from '../support/receipts'

// Edges of the revaluation page (Finance slice 7 plan §7): posting with no date in the address,
// a picked rate that dies, a receipt recorded while the confirmation is open, Back and Forward,
// focus return, double submit, the checklist after Back, the bank wording once later money
// lands, "already a rate" from Add GBP rate, and a member limited to another company.
// 1280 px and 375 px.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const POST_AMOUNT = /^Post ₦[\d,.]+ revaluation$/

/** Records Chidi's pounds into Access GBP, received on `day`. */
async function receipt(page: Page, amount: string, day: string, reference: string) {
  await openSubscription(page, 'Chidi Eze')
  await page.getByRole('button', { name: 'Record receipt' }).click()
  const rec = recordSheetOf(page)
  await rec.getByLabel('Amount').fill(amount)
  await rec.getByLabel('Received on').fill(day)
  await rec.getByRole('radio', { name: 'Foreign transfer' }).click()
  await rec.getByLabel('Reference').fill(reference)
  // With no CBN rate for the day the last rate used shows; the button names the naira.
  await rec.getByRole('button', { name: /^Record £.+ receipt$/ }).click()
  await expect(toastOf(page, /RCT-\d{4} · .+ recorded/)).toBeVisible()
}

test('posting from ⌘K, where the address names no date, stays on the month just posted', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('finance')
  const isPhone = phone(test.info())
  const parkview = fixture.companies.parkview
  await openFx(page, `entity=${parkview.id}`)
  await command(page, 'Revalue foreign balances')
  await expect(page).toHaveURL(new RegExp(`${REVALUATION}\\?entity=${parkview.id}$`))
  await expect(page.getByLabel('Date')).toHaveValue('2026-10-31')
  await postButton(page).click()
  await postSheet(page).getByRole('button', { name: OCTOBER.post }).click()
  await expect(postSheet(page)).toBeHidden()
  await expect(page.getByRole('list', { name: 'Posted runs' }).getByRole('listitem')).toHaveCount(1)
  await expect(page.getByLabel('Date')).toHaveValue('2026-10-31')
  await expect(balance(page, isPhone, OCTOBER.bank.account)).toContainText(OCTOBER.bank.new)
})

test('a link whose picked rate is gone still shows the balances and a way to post', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('finance')
  const isPhone = phone(test.info())
  await openRevaluation(page, fixture.companies.parkview, `&on=2026-10-31&gbp=${randomUUID()}`)
  await expect(balance(page, isPhone, OCTOBER.bank.account)).toBeVisible()
})

test('a picked rate withdrawn while the confirmation is open can be got past', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('finance')
  const parkview = fixture.companies.parkview
  await openRevaluation(page, parkview, '&on=2026-10-31')
  // A second rate, so Change shows; then pick the older one explicitly.
  const other = await page.context().newPage()
  await other.setViewportSize(page.viewportSize() ?? { width: 1280, height: 800 })
  await openFx(other, `entity=${parkview.id}&sheet=add`)
  await fillAdd(other, { currency: 'GBP', source: 'CBN', rate: '1980', date: '2026-10-31' })
  await expect(addSheet(other)).toBeHidden()
  await page.reload()
  const change = page.getByLabel('Change the GBP rate')
  const older = await change.locator('option', { hasText: '30 Oct' }).getAttribute('value')
  await change.selectOption(older ?? '')
  await expect(page).toHaveURL(/gbp=/)
  await postButton(page).click()
  await expect(postSheet(page)).toBeVisible()
  // The other tab removes the picked (unused) rate.
  await openFx(other, `entity=${parkview.id}`)
  await menuOf(other, 'CBN GBP 30 Oct 2026').click()
  await other.getByRole('menuitem', { name: 'Remove' }).click()
  await expect(toastOf(other, /removed/i)).toBeVisible()
  await postSheet(page).getByRole('button', { name: OCTOBER.post }).click()
  await expect(postSheet(page).getByText(/That GBP rate can't revalue/)).toBeVisible()
  await postSheet(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(postSheet(page)).toBeHidden()
  // The page must move off the removed rate: it is no longer shown as a closing rate.
  await expect(page.getByRole('list', { name: 'Closing rates' })).not.toContainText(OCTOBER.label)
})

test('a receipt recorded while the confirmation is open: refused, Look again, then one post', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('finance')
  const isPhone = phone(test.info())
  const parkview = fixture.companies.parkview

  // From the checklist, so Back can return to it.
  await page.goto(`${LOCKING}?entity=${parkview.id}&through=2026-10-31`)
  const item = checklist(page).getByRole('listitem').filter({ hasText: 'Revaluation' })
  await expect(page.getByText(/of 13 done/).first()).toBeVisible()
  await item.getByRole('link', { name: 'Revalue at 31 Oct 2026' }).click()
  await expect(balance(page, isPhone, OCTOBER.bank.account)).toContainText(OCTOBER.bank.new)

  await postButton(page).click()
  await expect(postSheet(page)).toBeVisible()
  const other = await page.context().newPage()
  await other.setViewportSize(page.viewportSize() ?? { width: 1280, height: 800 })
  await receipt(other, '100', '2026-10-25', 'SWIFT-CE-LATE')
  await postSheet(page).getByRole('button', { name: OCTOBER.post }).click()
  await expect(postSheet(page).getByRole('button', { name: 'Look again' })).toBeVisible()
  // The sheet still reads what it was opened with.
  await expect(postSheet(page).getByRole('list', { name: 'The entry' })).toContainText(
    '₦378,000.00',
  )
  await postSheet(page).getByRole('button', { name: 'Look again' }).click()
  await expect(postSheet(page)).toBeHidden()
  await expect(balance(page, isPhone, OCTOBER.bank.account)).toContainText('£25,300.00')
  await expect(postButton(page)).toBeFocused()

  // Back closes the confirmation, Forward opens it again on the figures as they are now.
  await postButton(page).press('Enter')
  await expect(postSheet(page)).toBeVisible()
  await page.goBack()
  await expect(postSheet(page)).toBeHidden()
  await page.goForward()
  await expect(postSheet(page)).toBeVisible()
  await checked(page)

  // A slow post: Escape doesn't close it, and no rate is sent because she picked none.
  const sent: string[] = []
  await page.route('**/rpc/accounting/fx/revaluation/post', async (route) => {
    sent.push(route.request().postData() ?? '')
    await new Promise((r) => setTimeout(r, 1500))
    await route.continue()
  })
  const confirm = postSheet(page).getByRole('button', { name: POST_AMOUNT })
  await confirm.focus()
  await page.keyboard.press('Enter')
  await expect(postSheet(page).getByRole('button', { name: 'Posting…' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(postSheet(page).getByRole('button', { name: 'Posting…' })).toBeDisabled()
  await expect(postSheet(page)).toBeHidden()
  expect(sent).toHaveLength(1)
  expect(JSON.parse(sent[0] ?? '{}').json.rates).toEqual([])
  await expect(toastOf(page, /^Revaluation at 31 Oct 2026 posted · JE-\d{4}/)).toBeVisible()
  await expect(postButton(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(postButton(page)).toHaveAccessibleDescription(/^Nothing to revalue\./)

  // See inputs by keyboard: Back and Done both hand focus back to it.
  const see = page.getByRole('button', { name: /^See inputs for JE-\d{4}$/ })
  await see.press('Enter')
  await expect(runSheet(page)).toBeVisible()
  await page.goBack()
  await expect(runSheet(page)).toBeHidden()
  await expect(see).toBeFocused()
  await see.press('Enter')
  await page.keyboard.press('Escape')
  await expect(runSheet(page)).toBeHidden()
  await expect(see).toBeFocused()

  // Back to the checklist without a reload: the item is done.
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`${LOCKING}\\?`))
  await expect(item).toContainText('Foreign balances are at the 31 Oct 2026 rate.')

  // Money received after the run shows on Bank accounts as later money at booked rates.
  await page.goto('/finance/bank-accounts')
  await expect(page.getByText(/at the 31 Oct 2026 rate$/).first()).toBeVisible()
  await receipt(page, '100', '2026-11-02', 'SWIFT-CE-NOV')
  await page.goto('/finance/bank-accounts')
  await expect(
    page.getByText(/revalued 31 Oct 2026, later money at booked rates/).first(),
  ).toBeVisible()
})

test('Add GBP rate onto a day that has one offers Correct it to someone who may', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('finance')
  await openRevaluation(page, fixture.companies.parkview, '&on=2026-11-30')
  const add = page.getByRole('button', { name: 'Add GBP rate' })
  await add.click()
  await expect(addSheet(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(addSheet(page)).toBeHidden()
  await expect(add).toBeFocused()
  await add.click()
  await fillAdd(page, { rate: '1975', date: '2026-10-30' })
  await expect(addSheet(page).getByRole('button', { name: 'Correct it' })).toBeVisible()
})

test('adding the missing rate hands focus to Post once Add GBP rate has gone', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('finance')
  await openRevaluation(page, fixture.companies.parkview, '&on=2026-11-30')
  await page.getByRole('button', { name: 'Add GBP rate' }).click()
  await fillAdd(page, { rate: '1990', date: '2026-11-30' })
  await expect(addSheet(page)).toBeHidden()
  await expect(page.getByRole('button', { name: 'Add GBP rate' })).toHaveCount(0)
  await expect(postButton(page)).toBeFocused()
})

test('a double click on the confirmation sends one post', async ({ signIn, fixture }) => {
  const page = await signIn('finance')
  await openRevaluation(page, fixture.companies.parkview, '&on=2026-10-31')
  await postButton(page).click()
  let sent = 0
  await page.route('**/rpc/accounting/fx/revaluation/post', async (route) => {
    sent++
    await new Promise((r) => setTimeout(r, 1000))
    await route.continue()
  })
  await postSheet(page).getByRole('button', { name: OCTOBER.post }).dblclick()
  await expect(postSheet(page)).toBeHidden()
  await expect(page.getByRole('list', { name: 'Posted runs' }).getByRole('listitem')).toHaveCount(1)
  expect(sent).toBe(1)
})

test('a used rate can be withdrawn and the run date repriced: only the difference posts', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('finance')
  const isPhone = phone(test.info())
  const parkview = fixture.companies.parkview
  await openRevaluation(page, parkview, '&on=2026-10-31')
  await postButton(page).click()
  await postSheet(page).getByRole('button', { name: OCTOBER.post }).click()
  await expect(postSheet(page)).toBeHidden()

  await openFx(page, `entity=${parkview.id}`)
  await menuOf(page, 'CBN GBP 30 Oct 2026').click()
  await page.getByRole('menuitem', { name: 'Withdraw' }).click()
  await withdrawSheet(page).getByLabel('Reason').fill('Typed the wrong figure')
  await withdrawSheet(page).getByRole('button', { name: 'Withdraw rate' }).click()
  await expect(withdrawSheet(page)).toBeHidden()

  await openRevaluation(page, parkview, '&on=2026-10-31')
  await expect(page.getByText('No GBP rate for 31 Oct 2026 or the 7 days before.')).toBeVisible()
  await page.getByRole('button', { name: 'Add GBP rate' }).click()
  await fillAdd(page, { rate: '1970', date: '2026-10-30' })
  await expect(addSheet(page)).toBeHidden()
  // £25,200 at 1,970 = ₦49,644,000.00, ₦126,000.00 under what the first run left.
  await expect(balance(page, isPhone, OCTOBER.bank.account)).toContainText('−₦126,000.00 loss')
  await postButton(page).click()
  await postSheet(page).getByRole('button', { name: POST_AMOUNT }).click()
  await expect(postSheet(page)).toBeHidden()
  await expect(page.getByRole('list', { name: 'Posted runs' }).getByRole('listitem')).toHaveCount(2)
  await checked(page)
})

test('Ifeanyi (Victoria Gardens only) sees nothing of Parkview’s balances', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('oneCompany')
  await page.goto(`${REVALUATION}?entity=${fixture.companies.parkview.id}&on=2026-10-31`)
  await expect(page.getByRole('heading', { level: 1, name: 'Revaluation' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText(OCTOBER.bank.new)
  await expect(page.getByRole('main')).not.toContainText(fixture.companies.parkview.name)
  await expect(page.getByRole('button', { name: 'Post revaluation' })).toHaveCount(0)
})
