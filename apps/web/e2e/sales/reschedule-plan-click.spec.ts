import { expectAccessible } from '../support/allocation-click'
import { confirmOf, expect, openSale, test, toastOf } from '../support/allocations'
import { sharedOn, sheetOf, stubShare } from '../support/overdue'
import {
  approveRequest,
  moreOf,
  openRequest,
  openReschedule,
  padActivity,
  phone,
  recordReceipt,
  rescheduleSheet,
  rowsOf,
  runReschedulePalette,
  scheduleOf,
  sendRequest,
} from '../support/reschedule'
import { sql } from '../support/sql'

// Click-through of J-SAL-05's screens (Sales slice 8 PR 7, owner's rule: every button): ⋯'s
// Reschedule plan, the sheet's three reasons, Show all N rows and Show fewer, Show the current
// schedule (phone), Keep schedule (with its discard confirm) and Send for approval; the waiting
// banner's See the request and Cancel request; the approval's Reject (comment needed) and
// Approve new schedule; Earlier schedules; Activity's Show more and Ask again; ⌘K Reschedule plan
// on and off a sale; the blockers' Open receipt and Open Approvals; and Share on the statement
// menu for a buyer with no email. 1280 and 375 px; axe light and dark on each new surface.

test.setTimeout(240_000)
test.use({ fixtureOption: 'reschedules', actionTimeout: 15_000 })

test('the sheet: reasons, Show all rows, the current schedule on a phone, Keep schedule and its confirm', async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  const sheet = await openReschedule(grace, 'Tunde Bakare')

  // The three reasons; the first is picked already.
  for (const reason of ['Catching up on overdue payments', 'Other', 'Buyer asked for more time']) {
    await sheet.getByRole('radio', { name: reason }).click()
    await expect(sheet.getByRole('radio', { name: reason })).toBeChecked()
  }

  // Show all N rows, then Show fewer.
  await sheet.getByLabel('New months').fill('12')
  const next = sheet.getByRole('region', { name: 'New', exact: true })
  const rows = rowsOf(scheduleOf(next, 'New schedule', testInfo), testInfo)
  await next.getByRole('button', { name: 'Show all 12 rows' }).click()
  await expect(rows.filter({ hasText: '₦2,450,000.00' })).toHaveCount(12)
  await next.getByRole('button', { name: 'Show fewer' }).click()
  await expect(next.getByRole('button', { name: 'Show all 12 rows' })).toBeVisible()

  // Phones keep the current schedule behind a button; from 1024 px it sits beside the new one.
  const now = sheet.getByRole('table', { name: 'Current schedule' })
  const nowList = sheet.getByRole('list', { name: 'Current schedule' })
  if (phone(testInfo)) {
    await expect(nowList).toBeHidden()
    await sheet.getByRole('button', { name: 'Show the current schedule' }).click()
    await expect(nowList).toBeVisible()
    await sheet.getByRole('button', { name: 'Hide the current schedule' }).click()
    await expect(nowList).toBeHidden()
  } else {
    await expect(sheet.getByRole('button', { name: 'Show the current schedule' })).toBeHidden()
    await expect(now).toBeVisible()
  }
  await expectAccessible(grace)

  // Keep schedule with something typed asks first; Keep editing keeps it, Discard leaves.
  await sheet.getByLabel('Why?').fill('Salary delayed until February.')
  await sheet.getByRole('button', { name: 'Keep schedule' }).click()
  const discard = confirmOf(grace, 'Discard your changes?')
  await discard.getByRole('button', { name: 'Keep editing' }).click()
  await expect(sheet.getByLabel('Why?')).toHaveValue('Salary delayed until February.')
  await sheet.getByRole('button', { name: 'Keep schedule' }).click()
  await discard.getByRole('button', { name: 'Discard changes' }).click()
  await expect(sheet).toBeHidden()
  await expect(grace).not.toHaveURL(/sheet=/)
  await expect(moreOf(grace)).toBeFocused()

  // An untouched sheet closes at once, and sending without Why? asks for it.
  await moreOf(grace).click()
  await grace.getByRole('menuitem', { name: 'Reschedule plan' }).click()
  await expect(sheet.getByLabel('New months')).toBeVisible()
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet.getByText('Say why, for the approvers.').first()).toBeVisible()
  await sheet.getByRole('button', { name: 'Keep schedule' }).click()
  await expect(sheet).toBeHidden()
})

test('waiting: See the request opens it, Cancel request puts ⋯ back', async ({ signIn }) => {
  const grace = await signIn('sales')
  const sheet = await openReschedule(grace, 'Tunde Bakare')
  await sendRequest(grace, sheet)
  const waiting = grace.getByRole('region', { name: 'Approval' })
  await waiting.getByRole('link', { name: 'See the request' }).click()
  await expect(grace).toHaveURL(/\/approvals/)
  await expect(grace.getByText('This is your own request.')).toBeVisible()
  await grace.goBack()
  await grace
    .getByRole('region', { name: 'Approval' })
    .getByRole('button', { name: 'Cancel request' })
    .click()
  await expect(toastOf(grace, 'Request cancelled')).toBeVisible()
  await expect(grace.getByRole('region', { name: 'Approval' })).toHaveCount(0)
  await expect(moreOf(grace)).toBeVisible()
  // Reschedule plan is back in ⋯.
  await moreOf(grace).click()
  await expect(grace.getByRole('menuitem', { name: 'Reschedule plan' })).toBeVisible()
})

test('Aisha rejects with a comment, then approves a second request; Earlier schedules opens', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  const aisha = await signIn('finance')
  const sheet = await openReschedule(grace, 'Tunde Bakare')
  await sendRequest(grace, sheet)

  // Reject needs a comment.
  await openRequest(aisha)
  await aisha.getByRole('button', { name: 'Reject' }).click()
  await expect(aisha.getByText(/comment|reason/i).first()).toBeVisible()
  await aisha.getByLabel(/^Comment/).fill('Ask for a bigger deposit first.')
  await aisha.getByRole('button', { name: 'Reject' }).click()
  await expect(toastOf(aisha, /rejected/i)).toBeVisible()
  await grace.reload()
  await expect(grace.getByRole('region', { name: 'Approval' })).toHaveCount(0)
  await expect(grace.getByRole('list', { name: 'Activity' })).toContainText(
    'Reschedule request rejected',
  )

  // A second request, approved: Earlier schedules (1) opens its version.
  const again = await openReschedule(grace, 'Tunde Bakare')
  await sendRequest(grace, again)
  await openRequest(aisha)
  await approveRequest(aisha, /^New schedule approved/)
  await grace.reload()
  const plan = grace.getByRole('region', { name: 'Payment plan' })
  const earlier = plan.getByRole('button', { name: 'Earlier schedules (1)' })
  await earlier.click()
  await expect(earlier).toHaveAttribute('aria-expanded', 'true')
  await expect(plan.getByRole('list', { name: 'Earlier schedules' })).toContainText('Version 1')
  await expectAccessible(grace)
  await earlier.click()
  await expect(earlier).toHaveAttribute('aria-expanded', 'false')
})

test('Activity: Show more pages on, and Ask again opens the sheet filled', async ({
  signIn,
  fixture,
}) => {
  const grace = await signIn('sales')
  const aisha = await signIn('finance')
  const sheet = await openReschedule(grace, 'Adaeze Okonkwo')
  await sendRequest(grace, sheet, 'Adaeze is between jobs until March.')
  await openSale(aisha, 'Adaeze Okonkwo')
  await recordReceipt(aisha, '500000', '₦500,000.00', 'FT26357CLK01')
  await openRequest(aisha)
  await aisha.getByRole('button', { name: 'Approve new schedule' }).click()
  await expect(toastOf(aisha, /expired|changed/i)).toBeVisible()

  padActivity(fixture.organizationId, new URL(grace.url()).pathname.split('/').pop() ?? '', 12)
  await grace.reload()
  const activity = grace.getByRole('list', { name: 'Activity' })
  await expect(activity).toContainText('Reschedule request expired')
  // Padded to more than ten lines: Show more is there, and pages the rest in.
  const more = grace.getByRole('button', { name: 'Show more' })
  await expect(more).toBeVisible()
  const before = await activity.getByRole('listitem').count()
  await more.click()
  await expect.poll(() => activity.getByRole('listitem').count()).toBeGreaterThan(before)
  await activity.getByRole('button', { name: 'Ask again' }).click()
  await expect(rescheduleSheet(grace).getByLabel('Why?')).toHaveValue(
    'Adaeze is between jobs until March.',
  )
  await expectAccessible(grace)
})

test('⌘K Reschedule plan opens the sale’s sheet, or picks a sale from the list', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  // On a sale: its own sheet.
  await openSale(grace, 'Tunde Bakare')
  await runReschedulePalette(grace)
  await expect(rescheduleSheet(grace)).toContainText('Tunde Bakare')
  await grace.keyboard.press('Escape')
  await expect(rescheduleSheet(grace)).toBeHidden()

  // Off a sale: the picker, then the chosen sale's sheet.
  await grace.goto('/sales/subscriptions')
  await runReschedulePalette(grace)
  const pick = sheetOf(grace, 'Reschedule plan')
  await expect(pick).toContainText('Pick the sale to reschedule.')
  await expectAccessible(grace)
  await pick.getByRole('button', { name: /Tunde Bakare/ }).click()
  await expect(grace).toHaveURL(/sheet=reschedule/)
  await expect(rescheduleSheet(grace).getByLabel('New months')).toBeVisible()
})

test('blockers: Open receipt on held cash and on a waiting reversal', async ({ signIn }) => {
  const owner = await signIn('owner')
  // A blocked sheet has no fields, so it is not waited for.
  const held = await openReschedule(owner, 'Kelechi Nwosu', false)
  await expect(held).toContainText(/is held for AML review on this sale/)
  await expectAccessible(owner)
  await held.getByRole('link', { name: 'Open receipt' }).click()
  await expect(owner).toHaveURL(/\/finance\/receipts\//)
  await expect(owner.getByRole('heading', { level: 1 })).toContainText('RCT-')

  // Aisha asks to reverse a receipt on Chidi; the sale can't be rescheduled until it's decided.
  const aisha = await signIn('finance')
  await aisha.goto('/finance/receipts?q=Chidi')
  await aisha.getByRole('link', { name: /^RCT-/ }).first().click()
  await aisha.getByRole('button', { name: /^More actions for RCT-/ }).click()
  await aisha.getByRole('menuitem', { name: 'Reverse receipt' }).click()
  const reverse = aisha.getByRole('dialog', { name: /^Reverse RCT-/ })
  await reverse.getByLabel('Reason').selectOption('recorded_twice')
  await reverse.getByLabel('Why?').fill('Recorded twice by mistake.')
  await reverse.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(aisha, /^Sent to .+ for approval/)).toBeVisible()

  await openSale(owner, 'Chidi Eze')
  await moreOf(owner).click()
  await owner.getByRole('menuitem', { name: 'Reschedule plan' }).click()
  const blocked = rescheduleSheet(owner)
  await expect(blocked).toContainText(/has a reversal waiting for approval\. Decide it first\./)
  await expect(blocked.getByRole('button', { name: 'Send for approval' })).toHaveCount(0)
  // A reversal's blocker opens the receipt, not Approvals: with Finance view the receipt comes first
  // (BlockerNote), though the plan's §8 lists Open Approvals here (reported).
  await expect(blocked.getByRole('link', { name: 'Open receipt' })).toBeVisible()
  await expectAccessible(owner)
})

test('a buyer with no email: approval says so, and Share on the statement menu shares it', async ({
  signIn,
  fixture,
}) => {
  sql(
    "update contacts set email = null where organization_id = $1 and lower(email) = 'tunde.bakare@example.com'",
    [fixture.organizationId],
  )
  const grace = await signIn('sales')
  const aisha = await signIn('finance')
  await stubShare(grace)
  const sheet = await openReschedule(grace, 'Tunde Bakare')
  await sendRequest(grace, sheet)
  await openRequest(aisha)
  await approveRequest(
    aisha,
    'New schedule approved · Tunde has no email. Share the statement from the sale.',
  )

  await grace.reload()
  await grace.getByRole('button', { name: 'Statement' }).click()
  // Share hands the statement to the device's share sheet (stubbed: it records what was shared).
  await grace.getByRole('menuitem', { name: 'Share' }).click()
  await expect.poll(async () => (await sharedOn(grace)).length).toBe(1)
})
