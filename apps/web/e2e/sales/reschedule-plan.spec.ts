import { expectAccessible, expectNoSidewaysScroll } from '../support/allocation-click'
import { confirmOf, expect, openSale, test, toastOf } from '../support/allocations'
import { sheetOf } from '../support/overdue'
import {
  approveRequest,
  moreOf,
  openRequest,
  openReschedule,
  phone,
  REQUEST_NOTE,
  recordReceipt,
  rescheduleSheet,
  rowsOf,
  scheduleEmail,
  scheduleOf,
  sendRequest,
  todayText,
} from '../support/reschedule'
import { sql } from '../support/sql'

// J-SAL-05 (Sales slice 8 plan §8): Grace (Sales) asks to move Tunde Bakare onto 12 months and
// Aisha (Finance) approves: the statement email goes out, Tunde leaves Overdue buyers and the
// sale reads rescheduled with Earlier schedules (1) and an Activity line. A payment landing while
// a request waits expires it on Approve ("Ask again" opens the sheet filled). Adaeze's part-paid
// instalment splits, Chidi's pound plan shows "≈ ₦", a waiting reschedule blocks an ending, nobody
// approves their own request, and no approval rule means no request. 1280 and 375 px; axe light
// and dark.

test.setTimeout(240_000)
test.use({ fixtureOption: 'reschedules', actionTimeout: 15_000 })

const TUNDE_EMAIL = 'tunde.bakare@example.com'

test('Grace reschedules Tunde Bakare onto 12 months, Aisha approves, and the sale reads rescheduled', async ({
  signIn,
  fixture,
}, testInfo) => {
  const grace = await signIn('sales')
  const sheet = await openReschedule(grace, 'Tunde Bakare')
  await expect(sheet).toContainText('Tunde Bakare · Lekki Pearl C-09')
  // Seven instalments are left, so the sheet starts on seven months, next due the plan's day.
  await expect(sheet.getByLabel('New months')).toHaveValue('7')
  await expect(sheet.getByRole('radio', { name: 'Buyer asked for more time' })).toBeChecked()
  await sheet.getByLabel('New months').fill('12')
  const summary = sheet.getByRole('region', { name: 'Old → new' })
  await expect(summary).toContainText(/Monthly\s*₦4,200,000\.00 → ₦2,450,000\.00/)
  await expect(summary).toContainText(/Ends\s*\d{1,2} \w{3} \d{4} → \d{1,2} \w{3} \d{4}/)
  await expect(summary).toContainText(/Balance stays\s*₦29,400,000\.00/)
  await expect(summary).toContainText('No interest or charges are added.')
  const next = sheet.getByRole('region', { name: 'New', exact: true })
  await next.getByRole('button', { name: 'Show all 12 rows' }).click()
  await expect(
    rowsOf(scheduleOf(next, 'New schedule', testInfo), testInfo).filter({
      hasText: '₦2,450,000.00',
    }),
  ).toHaveCount(12)
  await expect(
    sheet
      .getByText(/Needs approval by Finance/)
      .locator('visible=true')
      .first(),
  ).toBeVisible()
  await expectAccessible(grace)
  await expectNoSidewaysScroll(grace)

  await sendRequest(grace, sheet)
  const waiting = grace.getByRole('region', { name: 'Approval' })
  await expect(waiting).toContainText('New schedule waiting for approval by Finance')
  await expect(waiting).toContainText(`Asked by Grace Umeh on ${todayText()}`)
  await expect(waiting).toContainText("The current schedule stays until it's approved.")
  // While it waits there is nothing to reschedule again.
  await moreOf(grace).click()
  await expect(grace.getByRole('menuitem', { name: 'Reschedule plan' })).toHaveCount(0)
  await grace.keyboard.press('Escape')
  await expectAccessible(grace)

  // Aisha reads the facts and both schedules, then approves.
  const aisha = await signIn('finance')
  await openRequest(aisha)
  await expect(aisha.getByText('Reschedule SUB-').first()).toBeVisible()
  await expect(aisha.getByText('₦29,400,000.00').first()).toBeVisible()
  await expect(aisha.getByText('Buyer asked for more time').first()).toBeVisible()
  await expect(aisha.getByText(REQUEST_NOTE).first()).toBeVisible()
  await expect(aisha.getByRole('region', { name: 'New schedule' })).toBeVisible()
  if (phone(testInfo)) {
    await aisha.getByRole('button', { name: 'Show the current schedule' }).click()
  }
  await expect(aisha.getByRole('region', { name: 'Now schedule' })).toBeVisible()
  await expectAccessible(aisha)
  await approveRequest(aisha, 'New schedule approved · emailed to Tunde')

  // The buyer's email: the new figures, and that what was paid is unchanged.
  const mail = await scheduleEmail(TUNDE_EMAIL, fixture.organizationName)
  expect(mail.subject).toBe(`${fixture.organizationName}: your new payment schedule for Unit C-09`)
  expect(mail.text).toContain('your balance of ₦29,400,000.00')
  expect(mail.text).toContain('12 monthly payments of ₦2,450,000.00')
  expect(mail.text).toContain("Payments you've already made are unchanged.")
  const attached = mail.attachments ?? []
  expect(attached.map((a) => a.name).join(' ')).toMatch(/\.pdf$/)

  // The sale: rescheduled today, the earlier schedule kept, and the Activity line.
  await grace.reload()
  await expect(grace.getByRole('region', { name: 'Approval' })).toHaveCount(0)
  const plan = grace.getByRole('region', { name: 'Payment plan' })
  await expect(plan).toContainText(`rescheduled ${todayText()}`)
  await plan.getByRole('button', { name: 'Earlier schedules (1)' }).click()
  const earlier = plan.getByRole('list', { name: 'Earlier schedules' })
  await expect(earlier).toContainText('Version 1')
  await expect(earlier).toContainText('Asked by Grace Umeh · approved by Aisha Bello')
  await expect(earlier).toContainText(REQUEST_NOTE)
  const activity = grace.getByRole('list', { name: 'Activity' })
  await expect(activity).toContainText('Payment plan rescheduled · 12 months from')
  await expect(activity).toContainText('approved by Aisha Bello')
  await expectAccessible(grace)

  // The statement downloads (its "Schedule revised on … Balance unchanged." line is in the PDF).
  await grace.getByRole('button', { name: 'Statement' }).click()
  const download = grace.waitForEvent('download')
  await grace.getByRole('menuitem', { name: 'Download PDF' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/)

  // Nobody is overdue now: Tunde has left Overdue buyers.
  await grace.goto('/sales/overdue')
  await expect(grace.getByText('Tunde Bakare')).toHaveCount(0)
})

test('a payment landing while the request waits expires it on Approve, and Ask again opens the sheet filled', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  const sheet = await openReschedule(grace, 'Adaeze Okonkwo')
  const months = await sheet.getByLabel('New months').inputValue()
  await sendRequest(grace, sheet, 'Adaeze is between jobs until March.')

  // Aisha records ₦500,000.00 on Adaeze, then approves the request that was asked before it.
  const aisha = await signIn('finance')
  await openSale(aisha, 'Adaeze Okonkwo')
  await recordReceipt(aisha, '500000', '₦500,000.00', 'FT26357RSCH1')
  await openRequest(aisha)
  await aisha.getByRole('button', { name: 'Approve new schedule' }).click()
  await expect(toastOf(aisha, /expired|payment landed|changed/i)).toBeVisible()

  // Grace's own request, now expired, reads why in its detail, with Ask again.
  await openRequest(grace, '?tab=mine', false)
  await expect(grace.getByText('A payment landed after this was asked. Ask again.')).toBeVisible()
  await expect(grace.getByRole('link', { name: 'Ask again' })).toBeVisible()
  await expectAccessible(grace)

  // The sale says so in Activity, and Ask again opens the sheet with what was asked.
  await openSale(grace, 'Adaeze Okonkwo')
  await expect(grace.getByRole('region', { name: 'Approval' })).toHaveCount(0)
  const activity = grace.getByRole('list', { name: 'Activity' })
  await expect(activity).toContainText('Reschedule request expired')
  await activity.getByRole('button', { name: 'Ask again' }).click()
  await expect(grace).toHaveURL(/sheet=reschedule&again=|again=.*sheet=reschedule/)
  const again = rescheduleSheet(grace)
  await expect(again.getByLabel('New months')).toHaveValue(months)
  await expect(again.getByLabel('Why?')).toHaveValue('Adaeze is between jobs until March.')
  // The new rows reflect the payment that landed: the part row on Instalment 8 now holds ₦845,831.00.
  await expect(again.getByRole('region', { name: 'What stays and moves' })).toContainText(
    'Instalment 8: ₦845,831.00 paid stays',
  )
  await expectAccessible(grace)
  await again.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(grace, /^Sent to .+ for approval/)).toBeVisible()
})

test('Adaeze’s part-paid instalment splits: the part row stays and the rest joins the balance', async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  const sheet = await openReschedule(grace, 'Adaeze Okonkwo')
  const stays = sheet.getByRole('region', { name: 'What stays and moves' })
  await expect(stays).toContainText(
    'Instalment 8: ₦345,831.00 paid stays; ₦2,133,336.00 joins the balance.',
  )
  const next = sheet.getByRole('region', { name: 'New', exact: true })
  const rows = rowsOf(scheduleOf(next, 'New schedule', testInfo), testInfo)
  // The part row keeps its old due date, so it sorts among the later rows.
  await next.getByRole('button', { name: 'Show all 18 rows' }).click()
  const part = rows.filter({ hasText: 'Instalment 8 · part · paid' })
  await expect(part).toContainText('₦345,831.00')
  await expect(part).toHaveCount(1)
  await expect(sheet.getByLabel('New months')).toHaveValue('17')
  await expect(rows.filter({ hasText: '₦2,458,824.00' }).first()).toBeVisible()
  await expectAccessible(grace)
  await expectNoSidewaysScroll(grace)
})

test('Chidi’s pound plan shows the naira beside each pound amount, and nothing is sent', async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  const sheet = await openReschedule(grace, 'Chidi Eze')
  const next = sheet.getByRole('region', { name: 'New', exact: true })
  await expect(next).toContainText(/≈ ₦ at ₦1,960\/£, /)
  const rows = rowsOf(scheduleOf(next, 'New schedule', testInfo), testInfo)
  await expect(rows.filter({ hasText: '£2,450.00' })).toHaveCount(6)
  await expect(rows.filter({ hasText: '≈ ₦4,802,000' })).toHaveCount(6)
  const summary = sheet.getByRole('region', { name: 'Old → new' })
  await expect(summary).toContainText(/Balance stays\s*£14,700\.00/)
  await expect(summary).toContainText('≈ ₦28,812,000')
  await expectAccessible(grace)
  await expectNoSidewaysScroll(grace)
  // Keep schedule leaves it as it was: no request, no banner.
  await sheet.getByRole('button', { name: 'Keep schedule' }).click()
  await expect(sheet).toBeHidden()
  await expect(grace.getByRole('region', { name: 'Approval' })).toHaveCount(0)
})

test('a waiting reschedule blocks marking the sale defaulted or cancelled', async ({ signIn }) => {
  const grace = await signIn('sales')
  const sheet = await openReschedule(grace, 'Tunde Bakare')
  await sendRequest(grace, sheet)

  await moreOf(grace).click()
  await grace.getByRole('menuitem', { name: 'Mark as defaulted' }).click()
  const blocked = sheetOf(grace, 'Mark as defaulted')
  await expect(blocked).toContainText(
    /A new schedule is waiting for approval on SUB-\d{4}\. Decide it first\./,
  )
  await expect(blocked.getByRole('button', { name: 'Send for approval' })).toHaveCount(0)
  await expect(blocked.getByRole('button', { name: 'Keep sale' })).toBeVisible()
  await expectAccessible(grace)
  await blocked.getByRole('button', { name: 'Keep sale' }).click()
  await expect(blocked).toBeHidden()
  // No confirm is waiting: the sale is untouched.
  await expect(confirmOf(grace, /^Cancel SUB-/)).toHaveCount(0)
})

test('the maker can’t approve their own request, only cancel it', async ({ signIn }) => {
  const grace = await signIn('sales')
  const sheet = await openReschedule(grace, 'Tunde Bakare')
  await sendRequest(grace, sheet)
  await openRequest(grace, '?tab=mine', false)
  await expect(grace.getByText('This is your own request.')).toBeVisible()
  await expect(grace.getByRole('button', { name: 'Approve new schedule' })).toHaveCount(0)
  await expect(grace.getByRole('button', { name: 'Cancel my request' })).toBeVisible()
  await expectAccessible(grace)
})

test('without an approval rule for the company the sheet refuses, and Send is off', async ({
  signIn,
  fixture,
}) => {
  // Removing the rule is something the app only lets an owner do from Approval rules; the test
  // does it in SQL (triggers off, so the steps go first).
  const rule =
    "select id from approval_rules where organization_id = $1 and action_key = 'sales.schedule.reschedule'"
  sql(
    `delete from approval_rule_step_roles where organization_id = $1 and step_id in (select id from approval_rule_steps where rule_id in (${rule}))`,
    [fixture.organizationId],
  )
  sql(`delete from approval_rule_steps where rule_id in (${rule})`, [fixture.organizationId])
  sql(
    "delete from approval_rules where organization_id = $1 and action_key = 'sales.schedule.reschedule'",
    [fixture.organizationId],
  )

  const grace = await signIn('sales')
  const sheet = await openReschedule(grace, 'Tunde Bakare')
  const company = fixture.entities.lekki.name
  await expect(sheet).toContainText(
    `Rescheduling a payment plan needs an approval rule for ${company}. Ask an owner to add one in Approval rules.`,
  )
  await sheet.getByLabel('Why?').fill(REQUEST_NOTE)
  await expect(sheet.getByRole('button', { name: 'Send for approval' })).toBeDisabled()
  await expectAccessible(grace)
})
