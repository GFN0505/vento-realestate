import { failing } from '../support/ledger-views'
import { approve, checked } from '../support/manual-journal'
import {
  companyCard,
  companyCards,
  expect,
  LOCKING,
  latestEnded,
  lockManySheet,
  lockMonth,
  monthHeading,
  openAllCompanies,
  openLocking,
  test,
  toastOf,
} from '../support/period-lock'

// Month locking · All companies and Lock many (Finance slice 6 PR 4, J-FIN-08 step 7), clicked
// through: every card, the header's Lock, the sheet's Cancel, Close, Escape and Back, the reason,
// the per-company results with each refusal, Try again, and people who can only look. 1280 px
// and 375 px, axe in light and dark, no sideways scroll.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const REASON = 'Held cash is with compliance; due 5 Dec'
const latest = latestEnded()
/** The companies' books start 30 Sep 2026, so a lock through the latest month covers October on. */
const span = latest.through.startsWith('2026-') ? `October–${latest.label}` : null
const headerLock = (page: import('@playwright/test').Page) =>
  page.getByRole('main').getByRole('button', { name: `Lock ${latest.month}`, exact: true })
const manyButton = (page: import('@playwright/test').Page, n: number) =>
  lockManySheet(page).getByRole('button', {
    name: `Lock ${latest.month} for ${n} ${n === 1 ? 'company' : 'companies'}`,
  })

test('All companies shows each company’s lock and month, and opens one', async ({
  signIn,
  fixture,
}) => {
  const { victoria, parkview, lekki, ikoyi } = fixture.companies
  const page = await signIn('finance')
  await openAllCompanies(page)
  await expect(page.getByRole('main').getByText('All companies', { exact: true })).toBeVisible()
  await expect(page.getByText(/^0 of \d+ companies locked through /)).toBeVisible()
  for (const c of [victoria, parkview, lekki]) {
    await expect(companyCard(page, c)).toContainText('Nothing locked yet')
    await expect(companyCard(page, c)).toContainText(span ?? latest.label)
  }
  await expect(companyCard(page, victoria)).toContainText('4 open items')
  await expect(companyCard(page, parkview)).toContainText('Ready to lock')
  await expect(companyCard(page, ikoyi)).toContainText("Its books haven't started.")
  await expect(companyCard(page, ikoyi)).toContainText('Not started')
  await checked(page)

  await companyCards(page).getByRole('link', { name: parkview.name, exact: true }).click()
  // The page opens on the months the card showed, not the company's first unlocked month.
  await expect(page).toHaveURL(
    new RegExp(`${LOCKING}\\?entity=${parkview.id}&through=${latest.through}`),
  )
  await expect(monthHeading(page, span ?? latest.label)).toBeVisible()
  await page.goBack()
  await expect(companyCards(page)).toBeVisible()
  await expect(page).not.toHaveURL(/entity=/)
})

test('Lock many: Cancel, Close, Escape and Back leave it, the reason kept', async ({
  signIn,
  fixture,
}) => {
  const { victoria, parkview, ikoyi } = fixture.companies
  const page = await signIn('finance')
  await openAllCompanies(page)
  const sheet = lockManySheet(page)
  const reason = sheet.getByLabel(/^Reason to lock with \d+ open items?$/)
  for (const dismiss of [
    () => sheet.getByRole('button', { name: 'Cancel' }).click(),
    () => sheet.getByRole('button', { name: 'Close' }).click(),
    () => page.keyboard.press('Escape'),
    () => page.goBack(),
  ]) {
    await headerLock(page).click()
    await expect(page).toHaveURL(/sheet=lock/)
    await expect(sheet).toBeVisible()
    await expect(sheet).toContainText(`Lock ${latest.label}?`)
    await dismiss()
    await expect(sheet).toBeHidden()
    await expect(page).not.toHaveURL(/sheet=/)
    await expect(headerLock(page)).toBeFocused()
  }

  await headerLock(page).click()
  const toLock = sheet.getByRole('list', { name: 'Companies to lock' })
  await expect(toLock.getByRole('listitem').filter({ hasText: victoria.name })).toContainText(
    '4 open items',
  )
  await expect(toLock.getByRole('listitem').filter({ hasText: parkview.name })).toContainText(
    'All done',
  )
  if (span) await expect(toLock).toContainText(`Locks ${span}`)
  const skipped = sheet.getByRole('list', { name: 'Won’t be locked' })
  await expect(skipped.getByRole('listitem').filter({ hasText: ikoyi.name })).toContainText(
    "Its books haven't started.",
  )
  await checked(page)

  // Nothing typed: the reason is asked for, and gets the cursor.
  const lockAll = manyButton(page, 3)
  await lockAll.click()
  await expect(sheet.getByRole('alert')).toHaveText(
    /^Say why you're locking with \d+ open items?\.$/,
  )
  await expect(reason).toBeFocused()
  await reason.fill('ab')
  await lockAll.click()
  await expect(sheet.getByRole('alert')).toHaveText('Say why in at least 3 characters')
  await reason.fill(REASON)
  await expect(sheet.getByRole('alert')).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await headerLock(page).click()
  await expect(reason).toHaveValue(REASON)
  await checked(page)
})

test('Lock many locks each company on its own and lists what happened', async ({
  signIn,
  fixture,
}) => {
  const { victoria, parkview, lekki, ikoyi } = fixture.companies
  const page = await signIn('finance')
  await openAllCompanies(page)
  await headerLock(page).click()
  const sheet = lockManySheet(page)
  await sheet.getByLabel(/^Reason to lock/).fill(REASON)
  await manyButton(page, 3).click()
  const notice = `${latest.label} locked for 3 companies`
  await expect(sheet.getByRole('heading', { name: notice })).toBeFocused()
  // The sheet shows the answer itself, titled for it; no toast covers it.
  await expect(sheet).toHaveAccessibleName('What happened')
  await expect(toastOf(page, notice)).toHaveCount(0)
  const results = sheet.getByRole('list', { name: 'What happened' }).getByRole('listitem')
  for (const c of [victoria, parkview, lekki])
    await expect(results.filter({ hasText: c.name })).toContainText('Locked')
  await expect(results.filter({ hasText: ikoyi.name })).toContainText(
    "Won’t be lockedIts books haven't started.",
  )
  await checked(page)
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toBeHidden()
  await expect(page).not.toHaveURL(/sheet=/)

  await expect(page.getByText(/^3 of \d+ companies locked through /)).toBeVisible()
  await expect(companyCard(page, victoria)).toContainText(`Locked through ${latest.day}`)
  await expect(companyCard(page, victoria).getByText('Locked', { exact: true })).toHaveCount(2)
  await expect(headerLock(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(headerLock(page)).toHaveAccessibleDescription(
    `Every company with books is locked through ${latest.day}.`,
  )
  await checked(page)

  await openLocking(page, victoria)
  await expect(page.getByText(`“${REASON}”`)).toBeVisible()
})

test('a company that changed under the sheet is skipped with why; the others still lock', async ({
  signIn,
  fixture,
}) => {
  const { victoria, parkview, lekki } = fixture.companies
  test.skip(span === null, 'the fixture world ends in 2026')
  const page = await signIn('finance')
  await openAllCompanies(page)
  await headerLock(page).click()
  const sheet = lockManySheet(page)
  await sheet.getByLabel(/^Reason to lock/).fill(REASON)

  // Meanwhile Tunde locks Parkview alone, and the owner approves Victoria's waiting journal.
  const tunde = await signIn('tunde')
  await openLocking(tunde, parkview, `&through=${latest.through}`)
  await lockMonth(tunde, `October–${latest.month}`)
  const owner = await signIn('owner')
  await approve(owner, /Clear part of suspense/, /^Approve/)

  await manyButton(page, 3).click()
  const notice = `${latest.label} locked for ${lekki.name}. 1 company skipped`
  await expect(sheet.getByRole('heading', { name: notice })).toBeVisible()
  const results = sheet.getByRole('list', { name: 'What happened' }).getByRole('listitem')
  await expect(results.filter({ hasText: lekki.name })).toContainText('Locked')
  await expect(results.filter({ hasText: parkview.name })).toContainText(
    `Already locked${latest.label} is already locked for ${parkview.name}.`,
  )
  await expect(results.filter({ hasText: victoria.name })).toContainText(
    /^.*Skipped.*lock again\.$/,
  )
  // The reason stays for the company that still needs it.
  await sheet.getByRole('button', { name: 'Done' }).click()
  await headerLock(page).click()
  await expect(sheet.getByLabel(/^Reason to lock/)).toHaveValue(REASON)
  await sheet.getByRole('button', { name: 'Cancel' }).click()

  // Next time the sheet has Victoria's new list, and locks it.
  await headerLock(page).click()
  await sheet.getByLabel(/^Reason to lock/).fill(REASON)
  await manyButton(page, 1).click()
  await expect(
    sheet.getByRole('heading', { name: `${latest.label} locked for ${victoria.name}` }),
  ).toBeVisible()
  await sheet.getByRole('button', { name: 'Done' }).click()
  await companyCards(page).getByRole('link', { name: victoria.name, exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`entity=${victoria.id}`))
  await expect(
    page.getByText(`Locked through ${latest.day}`, { exact: false }).first(),
  ).toBeVisible()
})

test('Try again brings back the page and a card’s checklist', async ({ signIn, fixture }) => {
  const { parkview } = fixture.companies
  const page = await signIn('finance')
  const pageBack = await failing(page, 'accounting/close/overview')
  await page.goto(LOCKING)
  await expect(page.getByText("Month locking couldn't load.")).toBeVisible()
  await checked(page)
  pageBack()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(companyCards(page)).toBeVisible()

  const listBack = await failing(page, 'accounting/close/checklist')
  await page.reload()
  const card = companyCard(page, parkview)
  await expect(card).toContainText("The checklist couldn't load.")
  await checked(page)
  listBack()
  await card.getByRole('button', { name: `Try again: ${parkview.name}'s checklist` }).click()
  await expect(card).toContainText('Ready to lock')
})

test('someone with Accounting view only sees every company, with no Lock', async ({ signIn }) => {
  const page = await signIn('reader')
  await openAllCompanies(page)
  await expect(page.getByRole('button', { name: /^Lock / })).toHaveCount(0)
  await checked(page)
  // A link straight to the sheet gives the page, and the address is tidied.
  await page.goto(`${LOCKING}?sheet=lock`)
  await expect(companyCards(page)).toBeVisible()
  await expect(page).not.toHaveURL(/sheet=/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
