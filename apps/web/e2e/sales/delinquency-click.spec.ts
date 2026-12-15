import { expectAccessible, expectNoSidewaysScroll } from '../support/allocation-click'
import { confirmOf, expect, openSale, test, toastOf } from '../support/allocations'
import { atLagos, overdueRowOf, phone, sharedOn, sheetOf, stubShare } from '../support/overdue'

// Click-through of J-SAL-04's Sales screens (Sales slice 7 PR 6, owner's rule: every button):
// Overdue buyers' search, where buyers live, sort, every chip, Clear filters, the boxes (the
// page's and a row's, Select on phones), the selection bar's Clear and Send reminder, the
// reminder sheet's Cancel, Share (phone) and Send, the row's ⋯ (Download statement, Open
// subscription, Call on phones), Log call (Cancel, the four outcomes, the date, Keep editing and
// Discard changes, submit); on the sale, Statement (Download PDF, Share, Email to buyer), Calls
// and reminders' Log call, Send reminder and Remove note; Home's tile, panel and queue links.
// 1280 and 375 px; axe light and dark on each new surface.

test.setTimeout(240_000)
test.use({ fixtureOption: 'overdue', actionTimeout: 15_000 })

test('Overdue buyers: search, where, sort, chips, Clear filters, boxes, the bar and the reminder sheet', async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  await stubShare(grace)
  await atLagos(grace, '10:00')
  // A sheet in the address with nothing behind it (a reload, an old link) is dropped, and never
  // springs open once a buyer is picked.
  await grace.goto('/sales/overdue?sheet=remind')
  await expect(grace.getByText('₦12,600,000 overdue · 1 buyer')).toBeVisible()
  await expect(grace).not.toHaveURL(/sheet=/)
  await grace.goto('/sales/overdue?sheet=log-call&sale=01900000-0000-7000-8000-000000000000')
  await expect(grace.getByText('₦12,600,000 overdue · 1 buyer')).toBeVisible()
  await expect(grace).not.toHaveURL(/sheet=/)
  await expect(grace.getByRole('dialog')).toHaveCount(0)

  // Every chip, then back to All.
  for (const chip of ['1–30 days', '31–60 days', '90+ days']) {
    await grace.getByRole('button', { name: chip }).click()
    await expect(grace.getByText('No overdue buyers match these filters')).toBeVisible()
  }
  await grace.getByRole('button', { name: '61–90 days' }).click()
  await expect(overdueRowOf(grace, 'Tunde Bakare', testInfo)).toBeVisible()
  await grace.getByRole('button', { name: 'All', exact: true }).click()
  await expect(grace).not.toHaveURL(/bucket=/)

  // Where buyers live and the sort.
  await grace.getByRole('combobox', { name: 'Where buyers live' }).selectOption('diaspora_uk')
  await expect(grace).toHaveURL(/segment=diaspora_uk/)
  await grace.getByRole('combobox', { name: 'Where buyers live' }).selectOption('')
  await grace.getByRole('combobox', { name: 'Sort' }).selectOption('amount')
  await expect(grace).toHaveURL(/sort=amount/)
  await grace.getByRole('combobox', { name: 'Sort' }).selectOption('oldest')
  await expect(grace).not.toHaveURL(/sort=/)

  // A search that finds nobody, then Clear filters.
  await grace.getByRole('searchbox', { name: 'Search buyer, phone, unit or SUB' }).fill('zzzz')
  await expect(grace.getByText('No overdue buyers match these filters')).toBeVisible()
  await expectAccessible(grace)
  await grace.getByRole('button', { name: 'Clear filters' }).click()
  const row = overdueRowOf(grace, 'Tunde Bakare', testInfo)
  await expect(row).toBeVisible()
  await expectNoSidewaysScroll(grace)

  // The boxes: the page's (computer) or Select (phone), a row's, and the bar's Clear.
  if (phone(testInfo)) {
    await grace.getByRole('button', { name: 'Select' }).click()
    await expect(grace.getByRole('button', { name: 'Done' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  } else {
    await grace.getByRole('checkbox', { name: 'Select every buyer on this page' }).click()
    await expect(grace.getByText('1 selected')).toBeVisible()
    await grace.getByRole('checkbox', { name: 'Select every buyer on this page' }).click()
    await expect(grace.getByText('1 selected')).toBeHidden()
  }
  await row.getByRole('checkbox', { name: 'Select Tunde Bakare' }).click()
  await expect(grace.getByText('1 selected')).toBeVisible()
  await expect(grace.getByRole('dialog')).toHaveCount(0)
  await grace.getByRole('button', { name: 'Clear' }).click()
  await expect(grace.getByText('1 selected')).toBeHidden()

  // The reminder sheet: Cancel, then (phone) Share, then Send.
  await row.getByRole('checkbox', { name: 'Select Tunde Bakare' }).click()
  await grace.getByRole('button', { name: 'Send reminder' }).click()
  const sheet = sheetOf(grace, 'Send reminder')
  await expect(sheet.getByRole('article', { name: 'Reminder to Tunde Bakare' })).toBeVisible()
  await expect(grace).toHaveURL(/sheet=remind/)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  await expect(grace).not.toHaveURL(/sheet=remind/)
  await grace.getByRole('button', { name: 'Send reminder' }).click()
  if (phone(testInfo)) {
    await expect(sheet.getByText('Sharing isn’t recorded on the sale.')).toBeVisible()
    await sheet.getByRole('button', { name: 'Share' }).click()
    expect((await sharedOn(grace))[0]).toContain('₦12,600,000.00')
  } else {
    await expect(sheet.getByRole('button', { name: 'Share' })).toHaveCount(0)
  }
  await expectAccessible(grace)
  await sheet.getByRole('button', { name: 'Send 1 reminder' }).click()
  await expect(toastOf(grace, 'Reminder sent to Tunde Bakare')).toBeVisible()
  await expect(grace.getByText('1 selected')).toBeHidden()
  await expect(sheet).toBeHidden()
})

test('a row: ⋯ Download statement, Call on phones, Open subscription; Log call’s buttons', async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  await grace.goto('/sales/overdue')
  const row = overdueRowOf(grace, 'Tunde Bakare', testInfo)

  // Log call: Cancel when clean, every outcome, the date only for a promise, the discard ask.
  await row.getByRole('button', { name: 'Log call with Tunde Bakare' }).click()
  const call = sheetOf(grace, 'Log call')
  await expect(grace).toHaveURL(/sheet=log-call&sale=/)
  await call.getByRole('button', { name: 'Cancel' }).click()
  await expect(call).toBeHidden()
  await row.getByRole('button', { name: 'Log call with Tunde Bakare' }).click()
  await call.getByRole('button', { name: 'Log call' }).click()
  await expect(call.getByText('Pick what happened')).toBeVisible()
  for (const outcome of ['Reached', 'No answer', 'Disputes the amount']) {
    await call.getByRole('radio', { name: outcome }).click()
    await expect(call.getByLabel('Promised to pay on')).toBeHidden()
  }
  await call.getByRole('radio', { name: 'Promised to pay' }).click()
  await expect(call.getByLabel('Promised to pay on')).toBeVisible()
  await call.getByLabel('Note (optional)').fill('Asked for a week')
  await expectAccessible(grace)
  await call.getByRole('button', { name: 'Cancel' }).click()
  const discard = confirmOf(grace, 'Discard your changes?')
  await discard.getByRole('button', { name: 'Keep editing' }).click()
  await expect(call.getByLabel('Note (optional)')).toHaveValue('Asked for a week')
  await call.getByRole('button', { name: 'Cancel' }).click()
  await discard.getByRole('button', { name: 'Discard changes' }).click()
  await expect(call).toBeHidden()
  await row.getByRole('button', { name: 'Log call with Tunde Bakare' }).click()
  await call.getByRole('radio', { name: 'No answer' }).click()
  await call.getByRole('button', { name: 'Log call' }).click()
  await expect(toastOf(grace, 'Call logged')).toBeVisible()
  await expect(row).toContainText(/Called \d{1,2} \w{3} · No answer/)

  // ⋯: Download statement, Call (phones), Open subscription.
  const actions = row.getByRole('button', { name: 'Actions for Tunde Bakare' })
  await actions.click()
  const download = grace.waitForEvent('download')
  await grace.getByRole('menuitem', { name: 'Download statement' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/)
  if (phone(testInfo)) {
    await expect(row.getByRole('link', { name: 'Call Tunde Bakare' })).toHaveAttribute(
      'href',
      /^tel:\+?\d+$/,
    )
  }
  // ⋯ Send reminder: just this buyer, then the sheet (Cancel leaves them picked).
  await actions.click()
  await expect(grace.getByRole('menuitem', { name: /^Call/ })).toHaveCount(0)
  await grace.getByRole('menuitem', { name: 'Send reminder' }).click()
  const remind = sheetOf(grace, 'Send reminder')
  await expect(remind.getByRole('article', { name: 'Reminder to Tunde Bakare' })).toBeVisible()
  await remind.getByRole('button', { name: 'Cancel' }).click()
  await expect(remind).toBeHidden()
  await actions.click()
  await grace.getByRole('menuitem', { name: 'Open subscription' }).click()
  await expect(grace.getByRole('heading', { level: 1 })).toContainText('SUB-')
})

test('the sale: Statement’s three, Calls and reminders’ Log call, Send reminder and Remove note', async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  await stubShare(grace)
  await openSale(grace, 'Tunde Bakare')
  const card = grace.getByRole('region', { name: 'Calls and reminders' })
  await expect(card).toContainText('Called · Promised to pay')
  await expect(card).toContainText('Reminder emailed')
  // On a phone the chase sits under the header too: Call (the dialler), Log call, Send reminder.
  const strip = grace.getByRole('region', { name: 'Chase Tunde Bakare' })
  if (phone(testInfo)) {
    await expect(strip.getByRole('link', { name: 'Call Tunde Bakare' })).toHaveAttribute(
      'href',
      /^tel:\+?\d+$/,
    )
    await strip.getByRole('button', { name: 'Log call' }).click()
    await expect(sheetOf(grace, 'Log call')).toBeVisible()
    await grace.keyboard.press('Escape')
    await expect(sheetOf(grace, 'Log call')).toBeHidden()
  } else {
    await expect(strip).toHaveCount(0)
  }

  // Statement: Download PDF, Share (phones), Email to buyer (then the day's cap is the server's).
  const statement = grace.getByRole('button', { name: 'Statement' })
  await statement.click()
  const download = grace.waitForEvent('download')
  await grace.getByRole('menuitem', { name: 'Download PDF' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/)
  if (phone(testInfo)) {
    await statement.click()
    await grace.getByRole('menuitem', { name: 'Share' }).click()
    await expect.poll(async () => (await sharedOn(grace)).length).toBe(1)
  }
  await statement.click()
  await grace.getByRole('menuitem', { name: 'Email to buyer' }).click()
  const emailIt = grace.getByRole('alertdialog', { name: /^Email statement to t•••@/ })
  await expect(emailIt).toBeVisible()
  await emailIt.getByRole('button', { name: 'Email statement' }).click()
  await expect(toastOf(grace, 'Statement emailed to Tunde Bakare')).toBeVisible()
  await expect(emailIt).toBeHidden()

  // Remove note: asks, then erases it; the call stays.
  await card.getByRole('button', { name: /^Remove note/ }).click()
  const confirm = confirmOf(grace, 'Remove this note?')
  await expectAccessible(grace)
  await confirm.getByRole('button', { name: 'Remove note' }).click()
  await expect(toastOf(grace, 'Note removed')).toBeVisible()
  await expect(card.getByText('Note removed')).toBeVisible()

  // Log call and Send reminder from the card open their sheets over the sale.
  await card.getByRole('button', { name: 'Log call' }).click()
  await expect(sheetOf(grace, 'Log call')).toContainText('Tunde Bakare · C-09')
  await grace.keyboard.press('Escape')
  await card.getByRole('button', { name: 'Send reminder' }).click()
  const remind = sheetOf(grace, 'Send reminder')
  await expect(remind.getByRole('article', { name: 'Reminder to Tunde Bakare' })).toBeVisible()
  await expect(grace).toHaveURL(/sheet=remind/)
  await remind.getByRole('button', { name: 'Cancel' }).click()
  await expect(remind).toBeHidden()
  await expectAccessible(grace)
})

test('Home: the Overdue tile, the panel’s buyer and See all, and the promise in the queue', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto('/')
  await grace
    .getByRole('link', { name: /Overdue/ })
    .filter({ hasText: '₦12.6m' })
    .click()
  await expect(grace).toHaveURL(/\/sales\/overdue/)
  await grace.goBack()
  const panel = grace.getByRole('region', { name: 'Overdue buyers' })
  await expect(panel).toContainText('C-09 · Lekki Pearl')
  await expect(panel).toContainText('61–90 days')
  await panel.getByRole('link', { name: /Tunde Bakare/ }).click()
  await expect(grace.getByRole('heading', { level: 1 })).toContainText('SUB-')
  await grace.goBack()
  await grace
    .getByRole('list', { name: 'Your queue' })
    .getByRole('link', { name: /^Open subscription: Tunde Bakare promised to pay today/ })
    .click()
  await expect(grace.getByRole('heading', { level: 1 })).toContainText('SUB-')
  await grace.goBack()
  await panel.getByRole('link', { name: 'See all 1 overdue buyers' }).click()
  await expect(grace.getByRole('heading', { level: 1, name: 'Overdue buyers' })).toBeVisible()
  await expectAccessible(grace)
})
