import { expectAccessible, expectNoSidewaysScroll } from '../support/allocation-click'
import { expect, openSale, test, toastOf } from '../support/allocations'
import {
  atLagos,
  dayMonth,
  lagosDayPlus,
  overdueRowOf,
  phone,
  QUIET_HOURS,
  sheetOf,
} from '../support/overdue'

// J-SAL-04, Sales side (Sales slice 7 plan §8): Grace sees "Tunde Bakare promised to pay today"
// and the Overdue tile on Home, opens Overdue buyers, filters 61–90 days, ticks Tunde, previews
// his reminder and sends it at 10:00 Lagos, logs a call with a new promise, and downloads his
// statement of account; at 21:00 Lagos the sheet says quiet hours up front and holds Send. Both
// clocks are set (support/overdue.ts atLagos). 1280 and 375 px; axe light and dark.

test.setTimeout(180_000)
test.use({ fixtureOption: 'overdue' })

test('Grace chases Tunde Bakare: Home, filter, reminder, Log call with a promise, statement', async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  await atLagos(grace, '10:00')
  await grace.goto('/')
  const queue = grace.getByRole('list', { name: 'Your queue' })
  await expect(queue).toContainText('Tunde Bakare promised to pay today')
  await expect(queue).toContainText('C-09 · ₦12,600,000.00 overdue')
  await expect(grace.getByText('₦12.6m').first()).toBeVisible()
  const panel = grace.getByRole('region', { name: 'Overdue buyers' })
  await expect(panel).toContainText('Tunde Bakare')
  await panel.getByRole('link', { name: 'See all 1 overdue buyers' }).click()

  // The list, filtered to 61–90 days.
  await expect(grace.getByRole('heading', { level: 1, name: 'Overdue buyers' })).toBeVisible()
  await expect(grace.getByText('₦12,600,000 overdue · 1 buyer')).toBeVisible()
  // The list dims while the filter's answer is on its way: wait for it before reading it.
  const filtered = grace.waitForResponse(/\/rpc\/sales\/overdue\/list/)
  await grace.getByRole('button', { name: '61–90 days' }).click()
  await filtered
  await expect(grace).toHaveURL(/bucket=61-90/)
  const row = overdueRowOf(grace, 'Tunde Bakare', testInfo)
  await expect(row).toContainText('₦12,600,000.00')
  await expect(row).toContainText('3 instalments')
  await expect(row).toContainText(`Promised ${dayMonth(lagosDayPlus(0))}`)
  await expectNoSidewaysScroll(grace)
  await expectAccessible(grace)

  // Tick Tunde (on a phone, Select first) and preview his reminder.
  if (phone(testInfo)) await grace.getByRole('button', { name: 'Select' }).click()
  await row.getByRole('checkbox', { name: 'Select Tunde Bakare' }).click()
  await expect(grace.getByText('1 selected')).toBeVisible()
  await grace.getByRole('button', { name: 'Send reminder' }).click()
  const sheet = sheetOf(grace, 'Send reminder')
  const preview = sheet.getByRole('article', { name: 'Reminder to Tunde Bakare' })
  await expect(preview).toContainText('₦12,600,000.00')
  await expect(preview).toContainText(/@/)
  await expectAccessible(grace)
  await sheet.getByRole('button', { name: 'Send 1 reminder' }).click()
  await expect(toastOf(grace, 'Reminder sent to Tunde Bakare')).toBeVisible()
  await expect(sheet).toBeHidden()
  // The picked buyer goes once the sheet has closed.
  await expect(grace.getByText('1 selected')).toBeHidden()
  await expect(row).toContainText(/Reminder \d{1,2} \w{3}/)

  // Log call: a new promise five days out.
  const promise = lagosDayPlus(5)
  await row.getByRole('button', { name: 'Log call with Tunde Bakare' }).click()
  const call = sheetOf(grace, 'Log call')
  await expect(call).toContainText('Tunde Bakare · C-09')
  await expect(call).toContainText('₦12,600,000.00 · 75 days')
  await expect(call).toContainText(
    `This replaces Tunde’s promise to pay on ${dayMonth(lagosDayPlus(0))}.`,
  )
  await call.getByRole('radio', { name: 'Promised to pay' }).click()
  await call.getByLabel('Promised to pay on').fill(promise)
  await call.getByLabel('Note (optional)').fill('Transfer goes out on Friday.')
  await expectAccessible(grace)
  await call.getByRole('button', { name: 'Log call' }).click()
  await expect(toastOf(grace, 'Call logged')).toBeVisible()
  await expect(call).toBeHidden()
  await expect(row).toContainText(`Promised ${dayMonth(promise)}`)

  // The sale: the promise on Calls and reminders, and the statement of account.
  await openSale(grace, 'Tunde Bakare')
  const card = grace.getByRole('region', { name: 'Calls and reminders' })
  await expect(card).toContainText(`Called · Promised to pay ${dayMonth(promise)}`)
  await expect(card).toContainText('Transfer goes out on Friday.')
  await grace.getByRole('button', { name: 'Statement' }).click()
  const download = grace.waitForEvent('download')
  await grace.getByRole('menuitem', { name: 'Download PDF' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/)
  await expectAccessible(grace)
})

test('the MD sees Overdue live on Home, and it opens Overdue buyers', async ({ signIn }) => {
  const owner = await signIn('owner')
  await owner.goto('/')
  const tile = owner.getByRole('link', { name: /Overdue/ }).filter({ hasText: '₦12.6m' })
  await expect(tile).toContainText('1 buyer')
  await tile.click()
  await expect(owner).toHaveURL(/\/sales\/overdue/)
  await expect(owner.getByText('₦12,600,000 overdue · 1 buyer')).toBeVisible()
})

test('at 21:00 Lagos the sheet says quiet hours up front and holds Send until 8am', async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  await atLagos(grace, '21:00')
  await grace.goto('/sales/overdue')
  const row = overdueRowOf(grace, 'Tunde Bakare', testInfo)
  if (phone(testInfo)) await grace.getByRole('button', { name: 'Select' }).click()
  await row.getByRole('checkbox', { name: 'Select Tunde Bakare' }).click()
  await grace.getByRole('button', { name: 'Send reminder' }).click()
  const sheet = sheetOf(grace, 'Send reminder')
  await expect(sheet.getByRole('status')).toHaveText(QUIET_HOURS)
  await expect(sheet.getByRole('alert')).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'Send 1 reminder (after 8am)' })).toBeDisabled()
  await expectAccessible(grace)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  // Nothing was sent, so the buyer stays picked.
  await expect(grace.getByText('1 selected')).toBeVisible()
})
