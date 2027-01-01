import type { Page, Route } from '@playwright/test'
import { expectNoSidewaysScroll } from '../support/allocation-click'
import { command, commandOptions } from '../support/chart'
import { checked } from '../support/manual-journal'
import {
  companyCard,
  companyCards,
  expect,
  LOCKING,
  latestEnded,
  lockManySheet,
  openAllCompanies,
  type PeriodLockFixture,
  test,
} from '../support/period-lock'
import { sql } from '../support/sql'

// Lock many's edges (Finance slice 6 PR 4): ⌘K and the keyboard alone, a member limited to some
// companies, whole-call refusals, the call in flight, one company's checklist failing, and the
// card as a whole. 1280 px and 375 px, axe in light and dark.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const REASON = 'Held cash is with compliance; due 5 Dec'
const latest = latestEnded()
const headerLock = (page: Page) =>
  page.getByRole('main').getByRole('button', { name: `Lock ${latest.month}`, exact: true })
const manyButton = (page: Page, n: number) =>
  lockManySheet(page).getByRole('button', {
    name: `Lock ${latest.month} for ${n} ${n === 1 ? 'company' : 'companies'}`,
  })
const focusInDialog = (page: Page) =>
  page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))

function limitTo(fixture: PeriodLockFixture, companyIds: string[]) {
  for (const id of companyIds)
    sql(
      `insert into member_entity_limits (organization_id, member_id, entity_id)
       select m.organization_id, m.id, $3 from members m join users u on u.id = m.user_id
       where m.organization_id = $1 and u.email = $2 returning id`,
      [fixture.organizationId, fixture.members.tunde.email, id],
    )
}

test('⌘K opens Lock many under All companies, and the keyboard alone locks', async ({
  signIn,
  fixture,
}, testInfo) => {
  const page = await signIn('finance')
  await openAllCompanies(page)
  const sheet = lockManySheet(page)

  await command(page, 'Lock a month')
  await expect(page).toHaveURL(new RegExp(`${LOCKING}\\?sheet=lock`))
  await expect(manyButton(page, 3)).toBeEnabled()
  await expect.poll(() => focusInDialog(page)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()

  await headerLock(page).focus()
  await page.keyboard.press('Enter')
  const reason = sheet.getByLabel(/^Reason to lock/)
  await expect(reason).toBeVisible()
  await expect.poll(() => focusInDialog(page)).toBe(true)
  if (testInfo.project.name === 'desktop') await expect(reason).toBeFocused()
  await reason.focus()
  await page.keyboard.type(REASON)
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(
    sheet.getByRole('heading', { name: `${latest.label} locked for 3 companies` }),
  ).toBeFocused()
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    expect(await focusInDialog(page)).toBe(true)
  }
  await sheet.getByRole('button', { name: 'Done' }).focus()
  await page.keyboard.press('Enter')
  await expect(sheet).toBeHidden()
  await expect(headerLock(page)).toBeFocused()
  await expect(companyCard(page, fixture.companies.parkview)).toContainText('Locked through')
})

// Lekki's delivery of 30 Oct 2026 is never billed, so from a month ending on or after 29 Dec 2026
// it is goods received over 60 days ago: one open item, and a reason for Lekki alone.
const lekkiAged = latest.through >= '2026-12-29'

test('a member limited to two companies sees and locks only those, a reason only for their own open items', async ({
  signIn,
  fixture,
}) => {
  const { victoria, parkview, lekki, ikoyi } = fixture.companies
  limitTo(fixture, [parkview.id, lekki.id])
  const page = await signIn('tunde')
  await openAllCompanies(page)
  await expect(companyCards(page).getByRole('listitem')).toHaveCount(2)
  await expect(page.getByText(/^0 of 2 companies locked through /)).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText(victoria.name)
  await expect(page.getByRole('main')).not.toContainText(ikoyi.name)
  await headerLock(page).click()
  const sheet = lockManySheet(page)
  await expect(manyButton(page, 2)).toBeEnabled()
  await expect(sheet).not.toContainText(victoria.name)
  const reason = sheet.getByLabel(/^Reason to lock/)
  if (lekkiAged) {
    await expect(reason).toHaveAccessibleName('Reason to lock with 1 open item')
    await expect(sheet).toContainText(`Saved with ${lekki.name}'s lock, which has open items.`)
  } else {
    await expect(reason).toHaveCount(0)
  }
  await expect.poll(() => focusInDialog(page)).toBe(true)
  await checked(page)
  if (lekkiAged) await reason.fill(REASON)
  await manyButton(page, 2).click()
  const results = sheet.getByRole('list', { name: 'What happened' }).getByRole('listitem')
  await expect(results).toHaveCount(2)
  await expect(results.filter({ hasText: parkview.name })).toContainText('Locked')
  await expect(results.filter({ hasText: lekki.name })).toContainText('Locked')
})

const refusal = (status: number, code: string, message: string, reason?: string) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify({
    json: { defined: false, code, status, message, ...(reason && { data: { reason } }) },
  }),
})

test('a refused or dropped call says so in the sheet and keeps the reason', async ({ signIn }) => {
  const page = await signIn('finance')
  await openAllCompanies(page)
  await headerLock(page).click()
  const sheet = lockManySheet(page)
  const reason = sheet.getByLabel(/^Reason to lock/)
  await reason.fill(REASON)
  let answer: (route: Route) => Promise<void> = (route) =>
    route.fulfill(refusal(429, 'TOO_MANY_REQUESTS', 'Too many tries. Wait a minute.'))
  await page.route('**/rpc/accounting/close/lockMany', (route) => answer(route))

  await manyButton(page, 3).click()
  await expect(sheet.getByRole('alert')).toHaveText('Too many tries. Wait a minute.')
  await expect(manyButton(page, 3)).toBeEnabled()
  await expect(reason).toHaveValue(REASON)
  await checked(page)

  answer = (route) => route.abort('failed')
  await manyButton(page, 3).click()
  await expect(sheet.getByRole('alert')).not.toHaveText('Too many tries. Wait a minute.')
  await expect(sheet.getByRole('alert')).toBeVisible()
  await expect(reason).toHaveValue(REASON)
  await expect(manyButton(page, 3)).toBeEnabled()

  for (const [code, message] of [
    ['not_month_end', 'Pick the last day of a month.'],
    ['company_level_required', 'Month locking is kept per company.'],
  ] as const) {
    answer = (route) => route.fulfill(refusal(400, 'BAD_REQUEST', message, code))
    await manyButton(page, 3).click()
    await expect(sheet.getByRole('alert')).toHaveText(message)
    await expect(manyButton(page, 3)).toBeDisabled()
    await expect(reason).toHaveValue(REASON)
    await sheet.getByRole('button', { name: 'Cancel' }).click()
    await headerLock(page).click()
    await expect(manyButton(page, 3)).toBeEnabled()
    await expect(sheet.getByRole('alert')).toHaveCount(0)
    await expect(reason).toHaveValue(REASON)
  }
})

test('while it locks, the sheet can’t be left; offline it can’t be pressed', async ({ signIn }) => {
  const page = await signIn('finance')
  await openAllCompanies(page)
  await headerLock(page).click()
  const sheet = lockManySheet(page)
  await sheet.getByLabel(/^Reason to lock/).fill(REASON)

  await page.context().setOffline(true)
  await expect(sheet.getByRole('alert')).toContainText("You're offline")
  await expect(manyButton(page, 3)).toBeDisabled()
  await page.context().setOffline(false)
  await expect(manyButton(page, 3)).toBeEnabled()

  let release: () => void = () => {}
  const held = new Promise<void>((r) => (release = r))
  await page.route('**/rpc/accounting/close/lockMany', async (route) => {
    await held
    await route.continue()
  })
  await manyButton(page, 3).click()
  await expect(sheet.getByRole('button', { name: 'Locking…' })).toBeDisabled()
  await expect(sheet.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toBeVisible()
  // No axe here: the spinner never stops, and the check waits for animations to end.
  await expectNoSidewaysScroll(page)
  release()
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeVisible()
})

test('one company’s checklist failing leaves it out, and its result opens it', async ({
  signIn,
  fixture,
}) => {
  const { parkview } = fixture.companies
  const page = await signIn('finance')
  await page.route('**/rpc/accounting/close/checklist', (route) =>
    route.request().postData()?.includes(parkview.id)
      ? route.fulfill(refusal(500, 'INTERNAL_SERVER_ERROR', 'Server error'))
      : route.continue(),
  )
  await openAllCompanies(page)
  await expect(companyCard(page, parkview)).toContainText("The checklist couldn't load.")
  await checked(page)
  await headerLock(page).click()
  const sheet = lockManySheet(page)
  const skipped = sheet.getByRole('list', { name: 'Won’t be locked' })
  await expect(skipped).toContainText("Its checklist couldn't load. Lock it on its own.")
  await sheet.getByLabel(/^Reason to lock/).fill(REASON)
  await checked(page)
  await manyButton(page, 2).click()
  const results = sheet.getByRole('list', { name: 'What happened' })
  await expect(results).toContainText("Its checklist couldn't load.")
  await results.getByRole('link', { name: parkview.name }).click()
  await expect(page).toHaveURL(new RegExp(`entity=${parkview.id}`))
  await expect(page).not.toHaveURL(/sheet=/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('view only: the whole card opens a company, and ⌘K offers no Lock', async ({
  signIn,
  fixture,
}) => {
  const { parkview } = fixture.companies
  const page = await signIn('reader')
  await openAllCompanies(page)
  const options = await commandOptions(page, 'Month')
  await expect(options.filter({ hasText: 'Go to Month locking' })).toBeVisible()
  await expect(options.filter({ hasText: 'Lock a month' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  const card = companyCard(page, parkview)
  const box = await card.boundingBox()
  await card.click({ position: { x: (box?.width ?? 100) - 12, y: 12 } })
  await expect(page).toHaveURL(new RegExp(`entity=${parkview.id}`))
})

test('a viewer gets no Lock under All companies', async ({ signIn }) => {
  const page = await signIn('viewer')
  await page.goto(`${LOCKING}?sheet=lock`)
  await page.waitForLoadState('networkidle')
  await expect(page.getByRole('button', { name: /^Lock / })).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
