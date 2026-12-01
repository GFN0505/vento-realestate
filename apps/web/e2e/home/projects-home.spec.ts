import type { Page } from '@playwright/test'
import { expect, PROJECT_NAMES, projectOf, test } from '../support/projects'
import { HOME_GREETING } from '../support/sign-in'

// Projects slice 1 on Home: the project manager's tile, queue and Milestones next 30 days; the
// owner's Project completion and Needs attention; and Land & legal's Home staying Land's.

async function openHome(page: Page) {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
}

test("the project manager's Project progress tile names the furthest behind project and how many are behind", async ({
  signIn,
}) => {
  const page = await signIn('pm')
  await openHome(page)

  const tile = page.getByRole('link', { name: /^Project progress/ })
  await expect(tile).toContainText('46%')
  await expect(tile).toContainText(PROJECT_NAMES.victoria)
  await expect(tile).toContainText('1 of 4 behind plan')
})

test('the queue lists the late roof slab and the caveat blocking Abuja Heights, and Update progress opens the sheet on that project', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await openHome(page)

  // The site diary adds "No diary yesterday" items on any day after a working day (none after a
  // Sunday), so only the slice 1 items are counted here.
  const items = page
    .getByRole('list', { name: 'Your queue' })
    .getByRole('listitem')
    .filter({ hasNotText: 'No diary yesterday' })
  await expect(items).toHaveCount(2)
  const late = items.filter({ hasText: 'Roof slab · Block C is 12 days late' })
  await expect(late).toContainText(PROJECT_NAMES.victoria)
  await expect(late).toContainText('Late')
  await expect(items.filter({ hasText: 'blocks new sales on Abuja Heights' })).toContainText(
    'Blocker',
  )
  await late.getByRole('link', { name: /^Update progress/ }).click()
  await expect(page).toHaveURL(
    new RegExp(`/projects/${projectOf(fixture, PROJECT_NAMES.victoria)}`),
  )
  await expect(page.getByRole('dialog', { name: 'Update progress' })).toBeVisible()
})

test("Milestones next 30 days lists the late roof slab first and Lekki Pearl's foundations", async ({
  signIn,
}) => {
  const page = await signIn('pm')
  await openHome(page)

  const panel = page.getByRole('region', { name: 'Milestones next 30 days' })
  await expect(panel).toContainText('Foundations complete')
  await expect(panel).toContainText(PROJECT_NAMES.lekki)
  await expect(panel).toContainText('Roof slab · Block C')
  await expect(panel).toContainText('Late')
})

test("the owner's Project completion tile counts active projects and those behind plan", async ({
  signIn,
}) => {
  const page = await signIn('owner')
  await openHome(page)

  const tile = page.getByRole('link', { name: /^Project completion/ })
  // Weighted by budget (slice 3): 43.00% in the sums (seed-costs.test.ts), read as a whole
  // number. Victoria Gardens Phase 2 (₦3.1bn), Parkview and Abuja Heights weigh their BoQs; Lekki
  // Pearl, without one, weighs their average.
  await expect(tile).toContainText('43%')
  await expect(tile).toContainText('4 active · 1 behind plan')
})

test("the owner's Needs attention shows the roof slab over 7 days late beside Land's blocked parcel", async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('owner')
  await openHome(page)

  const items = page.getByRole('list', { name: 'Needs attention' }).getByRole('listitem')
  const slab = items.filter({ hasText: 'Roof slab · Block C' })
  await expect(slab).toContainText(PROJECT_NAMES.victoria)
  await expect(slab).toContainText('12 days late')
  await expect(items.filter({ hasText: 'Caveat blocks sales on Idu family land' })).toHaveCount(1)
  await slab.getByRole('link').first().click()
  await expect(page).toHaveURL(
    new RegExp(`/projects/${projectOf(fixture, PROJECT_NAMES.victoria)}`),
  )
})

test('the Land & legal home is still Land: no project queue, no project filter', async ({
  signIn,
}) => {
  const page = await signIn('landLegal')
  await openHome(page)

  await expect(page.getByRole('link', { name: /^Titles in progress/ })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Your queue' })).not.toContainText('Roof slab')
  await expect(page.getByRole('region', { name: 'Milestones next 30 days' })).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Project', exact: true })).toHaveCount(0)
})

test('Sales has no project parts on Home', async ({ signIn }) => {
  const page = await signIn('sales')
  await openHome(page)

  await expect(page.getByRole('link', { name: /^Project (progress|completion)/ })).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'Needs attention' })).toHaveCount(0)
})
