import { phone } from '../support/allocation-click'
import { command, commandOptions } from '../support/chart'
import { setReleaseOverride } from '../support/fixtures'
import { failing } from '../support/ledger-views'
import { checked } from '../support/manual-journal'
import {
  checklist,
  expect,
  LOCKING,
  lockButton,
  lockManySheet,
  lockMonth,
  lockSheet,
  monthHeading,
  openLocking,
  reopenButton,
  reopenSheet,
  sendSheet,
  test,
  toastOf,
} from '../support/period-lock'

// J-FIN-08 steps 1 and 3 clicked through (Finance slice 6 PR 3): Lock, Lock through, the refusals
// in the sheet, Reopen by approval and by a sole owner, every link, history, ⌘K, the trial
// balance link, the flag off and view-only people. 1280 px and 375 px, axe in light and dark,
// no sideways scroll.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

/** Before 1 Jan 2027 December hasn't ended, so nothing is left to lock after November. */
const decemberRunning = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date()) < '2027-01-01'

const REASON = 'Held cash is with compliance; due 5 Dec'

test('locks a finished month with nothing open; Back, Cancel, Escape and focus', async ({
  signIn,
  fixture,
}) => {
  const { victoria } = fixture.companies
  const page = await signIn('finance')
  await openLocking(page, victoria)
  await expect(page.getByText('Nothing locked yet. The books start on 1 Oct 2026.')).toBeVisible()
  await expect(monthHeading(page, 'October 2026')).toBeVisible()
  await expect(page.getByText(/^(\d+) of \1 done$/)).toBeVisible()
  await expect(page.getByText('No months locked yet.')).toBeVisible()
  await expect(reopenButton(page)).toHaveCount(0)
  await checked(page)

  const sheet = lockSheet(page)
  for (const dismiss of [
    () => page.goBack(),
    () => sheet.getByRole('button', { name: 'Cancel' }).click(),
    () => page.keyboard.press('Escape'),
    () => sheet.getByRole('button', { name: 'Close' }).click(),
  ]) {
    await lockButton(page, 'October').click()
    await expect(page).toHaveURL(/sheet=lock/)
    await expect(sheet).toBeVisible()
    await dismiss()
    await expect(sheet).toBeHidden()
    await expect(page).toHaveURL(new RegExp(`${LOCKING}\\?entity=${victoria.id}$`))
    await expect(lockButton(page, 'October')).toBeFocused()
  }

  await lockButton(page, 'October').click()
  await expect(sheet).toContainText('Anything dated 1–31 Oct 2026')
  await expect(sheet).toContainText('Deliveries saved for October 2026 post on 1 Nov 2026')
  await expect(sheet.getByLabel(/^Reason to lock/)).toHaveCount(0)
  await checked(page)
  await sheet.getByRole('button', { name: 'Lock October' }).click()
  await expect(toastOf(page, `October 2026 locked for ${victoria.name}`)).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(
    page.getByText(/^Locked through 31 Oct 2026 · locked .+ by Aisha Bello$/),
  ).toBeVisible()
  await expect(monthHeading(page, 'November 2026')).toBeVisible()
  await expect(monthHeading(page, 'November 2026')).toBeFocused()
  await expect(page.getByText(/^Locked \d{1,2} \w+ \d{4} by Aisha Bello$/)).toBeVisible()
  await checked(page)

  // History opens to what the lock saw.
  const seen = page.getByText('What the checklist showed')
  await seen.click()
  await expect(page.getByText('· Done').first()).toBeVisible()
  await checked(page)
  await seen.click()
  await expect(page.getByText('· Done').first()).toBeHidden()
})

test('open items link to where each is fixed, and locking them needs a reason', async ({
  signIn,
  fixture,
}) => {
  const { victoria } = fixture.companies
  const page = await signIn('finance')
  await openLocking(page, victoria)
  await lockMonth(page, 'October')
  await expect(monthHeading(page, 'November 2026')).toBeVisible()
  // Eleven items with vendor bills (Finance slice 8): trade payables and goods over 60 days done.
  await expect(page.getByText('7 of 11 done')).toBeVisible()
  const list = checklist(page)
  await expect(list).toContainText('₦14,000,000.00')
  await expect(list).toContainText('₦250,000.00')
  await expect(list).toContainText('₦120,000.00')
  await expect(list).toContainText('₦500,000.00')
  await checked(page)

  const here = new RegExp(`${LOCKING}\\?entity=`)
  await list.getByRole('link', { name: 'Open held receipts' }).click()
  await expect(page).toHaveURL(/\/finance\/receipts\?.*status=held/)
  await expect(page.getByText('₦14,000,000.00').first()).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(here)
  // Suspense, buyer money and opening balance equity are open; done items keep their links.
  const openLedgers = list
    .getByRole('listitem')
    .filter({ hasText: 'Open: ' })
    .getByRole('link', { name: /^Open \d+ ledger$/ })
  await expect(openLedgers).toHaveCount(3)
  const ledgers = 3
  for (let i = 0; i < ledgers; i++) {
    await openLedgers.nth(i).click()
    await expect(page).toHaveURL(/\/finance\/accounting\/ledger\?.*from=2026-11-01&to=2026-11-30/)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(here)
  }

  // A done Trade payables keeps its link: Bills to pay for the company.
  const section = page.getByRole('region', { name: 'Checklist' })
  await section.getByText('7 done').click()
  await section.getByRole('link', { name: 'Open bills to pay' }).click()
  await expect(page).toHaveURL(new RegExp(`/finance/bills\\?entity=${victoria.id}`))
  await expect(page.getByRole('heading', { level: 1, name: 'Bills' })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(here)

  await expect(page.getByRole('heading', { name: 'Journals waiting for approval' })).toBeVisible()
  await page.getByRole('link', { name: 'Clear part of suspense' }).click()
  await expect(page).toHaveURL(/\/approvals\?.*id=/)
  await expect(page.getByText('Clear part of suspense').first()).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(here)

  await lockButton(page, 'November').click()
  const sheet = lockSheet(page)
  await expect(sheet.getByText('4 items are still open.')).toBeVisible()
  await expect(sheet.getByRole('link', { name: 'Clear part of suspense' })).toBeVisible()
  const reason = sheet.getByLabel('Reason to lock with 4 open items')
  await sheet.getByRole('button', { name: 'Lock November' }).click()
  await expect(sheet.getByRole('alert')).toHaveText("Say why you're locking with 4 open items.")
  await expect(reason).toBeFocused()
  await reason.fill('  ab  ')
  await sheet.getByRole('button', { name: 'Lock November' }).click()
  await expect(sheet.getByRole('alert')).toHaveText('Say why in at least 3 characters')
  await reason.fill(REASON)
  await expect(sheet.getByRole('alert')).toHaveCount(0)
  await checked(page)
  await reason.press('ControlOrMeta+Enter')
  await expect(toastOf(page, `November 2026 locked for ${victoria.name}`)).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(page.getByText(`“${REASON}”`)).toBeVisible()
  await expect(page.getByText(/by Aisha Bello · 4 open items$/)).toBeVisible()
  await page.getByText('What the checklist showed').first().click()
  await expect(page.getByRole('main')).toContainText('₦14,000,000.00')
  await checked(page)
})

test('Lock through locks two months in one go', async ({ signIn, fixture }) => {
  const { parkview } = fixture.companies
  const page = await signIn('finance')
  await openLocking(page, parkview)
  const through = page.getByLabel('Lock through')
  await through.selectOption({ label: 'November 2026' })
  await expect(page).toHaveURL(/through=2026-11-30/)
  await expect(page.getByText('Locks October–November 2026')).toBeVisible()
  await through.selectOption({ label: 'October 2026' })
  await expect(page).not.toHaveURL(/through=/)
  await expect(page.getByText('Locks October–November 2026')).toHaveCount(0)
  await through.selectOption({ label: 'November 2026' })
  await checked(page)

  // Two months: the button names both (ui-designer, slice 6 PR 3 fix pass).
  await lockButton(page, 'October–November').click()
  const sheet = lockSheet(page)
  await expect(sheet).toContainText(`Lock October–November 2026 for ${parkview.name}?`)
  await expect(sheet).toContainText('Anything dated 1 Oct – 30 Nov 2026')
  await sheet.getByRole('button', { name: 'Lock October–November' }).click()
  await expect(toastOf(page, `October–November 2026 locked for ${parkview.name}`)).toBeVisible()
  await expect(page.getByText(/^Locked through 30 Nov 2026/)).toBeVisible()
  await expect(page.getByText('October–November 2026', { exact: true })).toBeVisible()

  if (decemberRunning()) {
    const lock = lockButton(page, 'December')
    await expect(lock).toHaveAttribute('aria-disabled', 'true')
    await expect(lock).toHaveAccessibleDescription(
      "December 2026 hasn't ended yet. You can lock it from 1 Jan 2027.",
    )
    await lock.click({ force: true })
    await expect(lockSheet(page)).toHaveCount(0)
    await checked(page)
  }
})

test('the list changing under the sheet is refused there, the reason kept', async ({
  signIn,
  fixture,
}) => {
  const { victoria } = fixture.companies
  const page = await signIn('finance')
  await openLocking(page, victoria)
  await lockMonth(page, 'October')
  await lockButton(page, 'November').click()
  const sheet = lockSheet(page)
  await sheet.getByLabel('Reason to lock with 4 open items').fill(REASON)

  const owner = await signIn('owner')
  await openLocking(owner, victoria)
  await owner.getByRole('link', { name: 'Clear part of suspense' }).click()
  await owner
    .getByRole('button', { name: /^Approve/ })
    .first()
    .click()
  const confirm = owner.getByRole('alertdialog')
  await expect(confirm.or(toastOf(owner, /./)).first()).toBeVisible()
  if (await confirm.isVisible()) await confirm.getByRole('button', { name: /^Approve/ }).click()
  await expect(toastOf(owner, /./).first()).toBeVisible()

  await sheet.getByRole('button', { name: 'Lock November' }).click()
  await expect(
    sheet.getByText('The open items changed since you looked. Check the list and lock again.'),
  ).toBeVisible()
  await expect(sheet.getByLabel('Reason to lock with 4 open items')).toHaveValue(REASON)
  await expect(page.locator('ul[aria-label="Checklist"]')).toContainText('₦175,000.00')
  await expect(sheet).not.toContainText('Clear part of suspense')
  await checked(page)
  await sheet.getByRole('button', { name: 'Lock November' }).click()
  await expect(toastOf(page, `November 2026 locked for ${victoria.name}`)).toBeVisible()
})

test('a lock moved under a Lock through sheet is refused there, the reason kept', async ({
  signIn,
  fixture,
}) => {
  const { victoria } = fixture.companies
  const page = await signIn('finance')
  await openLocking(page, victoria, '&through=2026-11-30')
  await lockButton(page, 'October–November').click()
  const sheet = lockSheet(page)
  await sheet.getByLabel(/^Reason to lock/).fill(REASON)

  const other = await signIn('tunde')
  await openLocking(other, victoria)
  await lockMonth(other, 'October')

  await sheet.getByRole('button', { name: 'Lock October–November' }).click()
  await expect(sheet.getByText(/changed while you were here/)).toBeVisible()
  await expect(sheet.getByLabel(/^Reason to lock/)).toHaveValue(REASON)
  await expect(sheet).toContainText(`Lock November 2026 for ${victoria.name}?`)
})

test('a month someone else just locked is refused in the sheet, not swapped for the next', async ({
  signIn,
  fixture,
}) => {
  const { parkview } = fixture.companies
  const page = await signIn('finance')
  await openLocking(page, parkview)
  await lockButton(page, 'October').click()
  const sheet = lockSheet(page)
  await expect(sheet).toContainText(`Lock October 2026 for ${parkview.name}?`)

  const other = await signIn('tunde')
  await openLocking(other, parkview)
  await lockMonth(other, 'October')

  const moved = page.waitForResponse(/\/rpc\/accounting\/close\/checklist/)
  await sheet.getByRole('button', { name: 'Lock October' }).click()
  // The page reads the lock and the next month's list again; the refusal must outlast that.
  await moved
  await page.waitForLoadState('networkidle')
  await expect(
    sheet.getByText(`October 2026 is already locked for ${parkview.name}.`),
  ).toBeVisible()
})

test('Reopen is sent for approval, waits, is cancelled, then approved by another owner', async ({
  signIn,
  fixture,
}) => {
  const { parkview } = fixture.companies
  const page = await signIn('tunde')
  await openLocking(page, parkview, '&through=2026-11-30')
  await lockMonth(page, 'October–November')

  const sheet = reopenSheet(page)
  await reopenButton(page).click()
  await expect(page).toHaveURL(/sheet=reopen/)
  await expect(sheet.getByText(/^November 2026 reopens\./)).toBeVisible()
  await sheet.getByLabel('Reopen from').selectOption({ label: 'October 2026' })
  await expect(sheet.getByText(/^October and November 2026 reopen\./)).toBeVisible()
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet.getByRole('alert')).toHaveText('Say why the months need to reopen')
  await sheet.getByLabel('Reason').fill('ab')
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet.getByRole('alert')).toHaveText('Say why in at least 3 characters')
  await sheet.getByLabel('Reason').fill('Missed bank charges')
  await checked(page)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  await expect(reopenButton(page)).toBeFocused()

  await reopenButton(page).click()
  await expect(sheet.getByLabel('Reason')).toHaveValue('Missed bank charges')
  await page.goBack()
  await expect(sheet).toBeHidden()
  await expect(reopenButton(page)).toBeFocused()

  await reopenButton(page).click()
  await sheet.getByLabel('Reopen from').selectOption({ label: 'October 2026' })
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  const send = sendSheet(page)
  await expect(send.getByText(/^Needs approval by Owner/)).toBeVisible()
  await expect(send).toContainText('Nothing locked')
  await checked(page)
  await send.getByRole('button', { name: 'Cancel' }).click()
  await expect(send).toBeHidden()
  await expect(sheet.getByLabel('Reason')).toHaveValue('Missed bank charges')
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await send.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(page, /approval/)).toBeVisible()

  const banner = page.getByText('Reopening from October 2026 waiting for approval by Owner')
  await expect(banner).toBeVisible()
  await expect(page.locator('#close-reopen-waiting')).toBeFocused()
  await expect(reopenButton(page)).toHaveCount(0)
  await checked(page)

  // Locking waits for it: on the card, and from a link straight to either sheet.
  if (decemberRunning())
    await expect(lockButton(page, 'December')).toHaveAttribute('aria-disabled', 'true')
  await openLocking(page, parkview, '&sheet=lock')
  await expect(lockSheet(page).getByRole('button', { name: /^Lock / })).toBeDisabled()
  await expect(lockSheet(page).getByRole('alert')).toContainText('waiting for approval')
  await lockSheet(page).getByRole('button', { name: 'Cancel' }).click()
  await openLocking(page, parkview, '&sheet=reopen')
  await expect(sheet.getByRole('alert')).toHaveText(
    'Reopening from October 2026 is already waiting for approval.',
  )
  await expect(sheet.getByRole('button', { name: 'Send for approval' })).toBeDisabled()
  await sheet.getByRole('button', { name: 'Cancel' }).click()

  await page.getByRole('link', { name: 'See the request' }).click()
  await expect(page).toHaveURL(/\/approvals\?/)
  await expect(
    page.getByText(`Reopen October–November 2026 · ${parkview.name}`).first(),
  ).toBeVisible()
  await page.goBack()
  await page.getByRole('button', { name: 'Cancel request' }).click()
  await expect(banner).toHaveCount(0)
  await expect(reopenButton(page)).toBeFocused()

  await reopenButton(page).click()
  await sheet.getByLabel('Reopen from').selectOption({ label: 'October 2026' })
  // What was asked is cleared once sent.
  await expect(sheet.getByLabel('Reason')).toHaveValue('')
  await sheet.getByLabel('Reason').fill('Missed bank charges')
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await send.getByRole('button', { name: 'Send for approval' }).click()
  await expect(banner).toBeVisible()

  // The second owner reads the page, approves from it and comes back without a reload.
  const owner = await signIn('secondOwner')
  await openLocking(owner, parkview)
  await expect(owner.getByRole('button', { name: 'Cancel request' })).toHaveCount(0)
  await owner.getByRole('link', { name: 'See the request' }).click()
  await owner.getByRole('button', { name: 'Approve: Reopen from October 2026' }).first().click()
  // Soft, so the page's own update is still checked when only the toast is wrong.
  await expect
    .soft(toastOf(owner, `October and November 2026 reopened for ${parkview.name}`))
    .toBeVisible()
  await expect(owner.getByText('Nothing here for')).toBeVisible()
  await owner.goBack()
  await expect(owner).toHaveURL(new RegExp(`${LOCKING}\\?entity=`))
  await expect(owner.getByText('Nothing locked yet. The books start on 1 Oct 2026.')).toBeVisible()
  await expect(owner.getByText(/^Reopened .+, approved by Folake Ade$/)).toBeVisible()
  await expect(monthHeading(owner, 'October 2026')).toBeVisible()
  await checked(owner)

  await page.reload()
  await expect(banner).toHaveCount(0)
  await expect(page.getByText(/^Reopened .+, approved by Folake Ade$/)).toBeVisible()
})

test.describe('one owner', () => {
  test.use({ soleOwner: true })

  test('the only owner confirms their own reopen', async ({ signIn, fixture }) => {
    const { parkview } = fixture.companies
    const page = await signIn('owner')
    await openLocking(page, parkview)
    await lockMonth(page, 'October')

    const sheet = reopenSheet(page)
    await reopenButton(page).click()
    await sheet.getByLabel('Reason').fill('Missed bank charges')
    await sheet.getByRole('button', { name: 'Send for approval' }).click()
    const confirm = page.getByRole('alertdialog', { name: 'Reopen October 2026?' })
    await expect(confirm).toContainText("You're the only owner, so October 2026 reopens now")
    await checked(page)
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(confirm).toBeHidden()
    await expect(sheet.getByLabel('Reason')).toHaveValue('Missed bank charges')
    await sheet.getByRole('button', { name: 'Send for approval' }).click()
    await confirm.getByRole('button', { name: 'Reopen', exact: true }).click()
    await expect(toastOf(page, `October 2026 reopened for ${parkview.name}`)).toBeVisible()
    await expect(page.getByText(/^Reopened .+, Olumide Bankole as the only owner$/)).toBeVisible()
    await expect(monthHeading(page, 'October 2026')).toBeFocused()
    await expect(reopenButton(page)).toHaveCount(0)
    await checked(page)
  })
})

test('a delivery that posted after its month is noted, and opens its entry', async ({
  signIn,
  fixture,
}) => {
  const { lekki } = fixture.companies
  const page = await signIn('finance')
  await openLocking(page, lekki)
  await expect(
    page.getByRole('heading', { name: 'Deliveries posted after their month' }),
  ).toBeVisible()
  await expect(page.getByText('Received 30 Oct 2026 · posted 1 Nov 2026')).toBeVisible()
  await checked(page)
  await page.getByRole('link', { name: /^GRN-\d+$/ }).click()
  await expect(page).toHaveURL(/\/finance\/accounting\/journals\//)
  await expect(page.getByRole('heading', { level: 1, name: /^JE-\d{4}/ })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`${LOCKING}\\?entity=`))
  await expect(page.getByText(/^Reopened .+ as the only owner$/)).toBeVisible()
})

test('Try again brings back the page and the checklist', async ({ signIn, fixture }) => {
  const { parkview } = fixture.companies
  const page = await signIn('finance')
  const companyBack = await failing(page, 'accounting/close/company')
  await openLocking(page, parkview)
  await expect(page.getByText("Month locking couldn't load.")).toBeVisible()
  await checked(page)
  companyBack()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(monthHeading(page, 'October 2026')).toBeVisible()

  const listBack = await failing(page, 'accounting/close/checklist')
  await openLocking(page, parkview)
  await expect(page.getByText("The checklist couldn't load.")).toBeVisible()
  listBack()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(checklist(page)).toBeVisible()
})

test('⌘K and the trial balance lead to Month locking', async ({ signIn, fixture }) => {
  const { parkview } = fixture.companies
  const page = await signIn('finance')
  await page.goto(`/finance/accounting/trial-balance?entity=${parkview.id}`)
  await page.getByRole('link', { name: 'Open month locking' }).click()
  await expect(page).toHaveURL(new RegExp(`${LOCKING}\\?entity=${parkview.id}`))
  await expect(monthHeading(page, 'October 2026')).toBeVisible()

  await page.goto(`/finance/accounting/trial-balance?entity=${parkview.id}`)
  await command(page, 'Go to Month locking')
  await expect(page).toHaveURL(new RegExp(`${LOCKING}\\?entity=${parkview.id}$`))

  await command(page, 'Lock a month')
  const sheet = lockSheet(page)
  await expect(sheet).toContainText(`Lock October 2026 for ${parkview.name}?`)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  await expect(page).not.toHaveURL(/sheet=/)
  await expect(lockButton(page, 'October')).toBeFocused()

  // With All companies: Lock many, for every company at once (PR 4).
  await page.goto(LOCKING)
  await expect(page.getByRole('list', { name: 'Companies' })).toBeVisible()
  await checked(page)
  await command(page, 'Lock a month')
  const many = lockManySheet(page)
  await expect(many.getByRole('list', { name: 'Companies to lock' })).toContainText(parkview.name)
  await page.goBack()
  await expect(many).toBeHidden()
  await expect(page).not.toHaveURL(/sheet=/)
})

test('the nav link opens the page', async ({ signIn, fixture }, testInfo) => {
  const { parkview } = fixture.companies
  const page = await signIn('finance')
  await page.goto(`/finance/accounting/trial-balance?entity=${parkview.id}`)
  if (phone(testInfo)) return test.skip(true, 'the phone nav is covered by ⌘K and the link')
  await page
    .getByRole('link', { name: /Month locking/ })
    .first()
    .click()
  await expect(page.getByRole('heading', { level: 1, name: 'Month locking' })).toBeVisible()
})

test('a company whose books have not started shows why and no sheet content', async ({
  signIn,
  fixture,
}) => {
  const { ikoyi } = fixture.companies
  const page = await signIn('finance')
  await openLocking(page, ikoyi, '&sheet=lock')
  await page.waitForLoadState('networkidle')
  await expect(page.getByRole('heading', { level: 1, name: 'Month locking' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Checklist' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Lock / })).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await checked(page)
})

test('someone with Accounting view only can read, not lock or reopen', async ({
  signIn,
  fixture,
}) => {
  const { parkview } = fixture.companies
  const page = await signIn('reader')
  await openLocking(page, parkview)
  await expect(checklist(page)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Lock / })).toHaveCount(0)
  await expect(reopenButton(page)).toHaveCount(0)
  await checked(page)
  const options = await commandOptions(page, 'Month')
  await expect(options.filter({ hasText: 'Go to Month locking' })).toBeVisible()
  await expect(options.filter({ hasText: 'Lock a month' })).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('a view-only person who follows a Lock link is told why, or gets no sheet', async ({
  signIn,
  fixture,
}) => {
  const { parkview } = fixture.companies
  const page = await signIn('reader')
  await openLocking(page, parkview, '&sheet=lock')
  await page.waitForLoadState('networkidle')
  const sheet = lockSheet(page)
  // A sheet offering a dead Lock button must say why it is dead (or not open at all).
  if (await sheet.isVisible()) {
    await expect(sheet.getByRole('button', { name: 'Lock October' })).toBeDisabled()
    await expect(sheet.getByRole('alert')).toContainText(/Only|can't/)
  }
})

test('a viewer without Accounting has no Month locking', async ({ signIn, fixture }) => {
  const page = await signIn('viewer')
  await page.goto(`${LOCKING}?entity=${fixture.companies.parkview.id}`)
  await expect(page.getByRole('button', { name: /^Lock / })).toHaveCount(0)
  await expect(checklist(page)).toHaveCount(0)
})

test('with finance.close off the page is not found and nothing leads to it', async ({
  signIn,
  fixture,
}) => {
  const { parkview } = fixture.companies
  setReleaseOverride(fixture.organizationId, 'finance.close', 'off')
  const page = await signIn('finance')
  await page.goto(`${LOCKING}?entity=${parkview.id}`)
  await expect(
    page.getByRole('heading', { name: /not found|can't find|doesn't exist/i }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /Month locking/ })).toHaveCount(0)
  await page.goto(`/finance/accounting/trial-balance?entity=${parkview.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Trial balance' })).toBeVisible()
  await expect(page.getByText(/isn't locked yet/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open month locking' })).toHaveCount(0)
  const options = await commandOptions(page, 'Month')
  await expect(options.filter({ hasText: /Month locking|Lock a month/ })).toHaveCount(0)
})
