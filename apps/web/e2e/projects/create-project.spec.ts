import type { Locator, Page } from '@playwright/test'
import { SAMPLE_CSV } from '../support/boq-import'
import { expect, PROJECT_NAMES, test, toastOf } from '../support/projects'

// J-PRJ-01: New project, the phases, Create project, the banner; and (step 4) the BoQ imported.

const START = '2027-02-01'
const HANDOVER = '2028-02-01'

async function openNewProject(page: Page): Promise<Locator> {
  await page.goto('/projects')
  await expect(page.getByRole('link', { name: PROJECT_NAMES.victoria })).toBeVisible()
  await page.getByRole('button', { name: 'New project' }).locator('visible=true').click()
  const sheet = page.getByRole('dialog', { name: 'New project' })
  await expect(sheet).toBeVisible()
  await expect(page).toHaveURL(/sheet=new/)
  return sheet
}

async function fillDetails(sheet: Locator, name: string, company: string) {
  await sheet.getByLabel('Project name').fill(name)
  await sheet.getByLabel('Company').selectOption({ label: company })
  await sheet.getByLabel('Planned start').fill(START)
  await sheet.getByLabel('Planned handover').fill(HANDOVER)
}

test('creating a project links a court-ordered parcel, drops a phase, and opens the page with the rose banner', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const sheet = await openNewProject(page)
  await fillDetails(sheet, 'Idu Court Phase 1', fixture.entities.victoria.name)

  await sheet.getByLabel('Parcels', { exact: true }).fill('Idu')
  const found = sheet.getByRole('list', { name: 'Parcels found' })
  await found.getByRole('button', { name: /Idu family land/ }).click()
  const chosen = sheet.getByRole('list', { name: 'Chosen parcels' })
  await expect(chosen).toContainText('Idu family land')
  await expect(chosen).toContainText('Encumbered · blocks new sales')
  // The first parcel fills the empty location.
  await expect(sheet.getByLabel('State')).not.toHaveValue('')

  await sheet.getByRole('button', { name: 'Next' }).click()
  await expect(sheet.getByText('Step 2 of 2', { exact: false })).toBeVisible()
  await sheet.getByRole('checkbox', { name: 'External works' }).uncheck()
  await expect(sheet.getByText('Removed')).toBeVisible()
  await expect(sheet.getByLabel('External works planned start')).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Create project' }).click()

  await expect(toastOf(page, 'Idu Court Phase 1 created')).toBeVisible()
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}/)
  await expect(page.getByRole('heading', { name: 'Idu Court Phase 1', level: 1 })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Plan & milestones' })).toBeVisible()
  // Land's rule, read on the page: the parcel's caveat blocks sales at once.
  await expect(page.getByRole('alert').filter({ hasText: 'blocked until it' })).toContainText(
    'Idu family land',
  )
  await expect(page.getByRole('link', { name: 'View parcel' })).toBeVisible()
  // Activity is a tab below 1024 px.
  const tab = page.getByRole('tab', { name: 'Activity' })
  if (await tab.isVisible()) await tab.click()
  await expect(page.getByRole('complementary', { name: 'Activity' })).toContainText(/created/i)
})

test('a project name already in use shows the hint, and Open it opens that project after the discard check', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const sheet = await openNewProject(page)

  await sheet.getByLabel('Project name').fill(PROJECT_NAMES.lekki)

  await expect(
    sheet.getByText(`There's already a project called ${PROJECT_NAMES.lekki}.`),
  ).toBeVisible()
  await sheet.getByRole('link', { name: 'Open it' }).click()
  // The typed name is an unsaved change, so leaving asks first.
  await page
    .getByRole('alertdialog', { name: 'Discard your changes?' })
    .getByRole('button', { name: 'Discard changes' })
    .click()
  await expect(page).toHaveURL(new RegExp(`/projects/${fixture.projects[PROJECT_NAMES.lekki]}`))
  await expect(page.getByRole('heading', { name: PROJECT_NAMES.lekki, level: 1 })).toBeVisible()
})

test('a phase date outside the project dates is refused with the copy and nothing is created', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const sheet = await openNewProject(page)
  await fillDetails(sheet, 'Outside Dates Estate', fixture.entities.victoria.name)
  await sheet.getByLabel('State').selectOption({ label: 'Lagos' })
  await sheet.getByLabel('LGA').selectOption({ index: 1 })
  await sheet.getByRole('button', { name: 'Next' }).click()

  await sheet.getByLabel('Handover planned end').fill('2028-06-01')
  await sheet.getByRole('button', { name: 'Create project' }).click()

  await expect(
    sheet.getByText('Keep phase dates between the planned start and handover'),
  ).toBeVisible()
  await expect(page).toHaveURL(/sheet=new/)
  await expect(toastOf(page, /created$/)).toHaveCount(0)
})

test('the first step names what is missing before moving on', async ({ signIn }) => {
  const page = await signIn('pm')
  const sheet = await openNewProject(page)

  await sheet.getByRole('button', { name: 'Next' }).click()

  await expect(sheet.getByText('Choose the company developing this project')).toBeVisible()
  await expect(sheet.getByText('Step 1 of 2', { exact: false })).toBeVisible()
})

test('Sales can read the Projects list but has no New project button', async ({ signIn }) => {
  const page = await signIn('sales')
  await page.goto('/projects')
  await expect(page.getByRole('link', { name: PROJECT_NAMES.victoria })).toBeVisible()

  await expect(page.getByRole('button', { name: 'New project' })).toHaveCount(0)
})

test('the journey ends with the BoQ imported: each phase gets its budget', async ({
  fixture,
  signIn,
}) => {
  test.setTimeout(90_000)
  const page = await signIn('pm')
  const sheet = await openNewProject(page)
  await fillDetails(sheet, 'Ikeja Gardens', fixture.entities.victoria.name)
  await sheet.getByLabel('State').selectOption({ label: 'Lagos' })
  await sheet.getByLabel('LGA').selectOption({ index: 1 })
  await sheet.getByRole('button', { name: 'Next' }).click()
  await sheet.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: 'Ikeja Gardens', level: 1 })).toBeVisible()

  await page.getByRole('tab', { name: 'BoQ' }).click()
  await page.getByRole('link', { name: 'Import BoQ' }).first().click()
  await page.getByLabel(/Choose (another )?file/).setInputFiles({
    name: 'sample.csv',
    mimeType: 'text/csv',
    buffer: SAMPLE_CSV,
  })
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await page.getByRole('button', { name: 'Check rows', exact: true }).click()
  await page.getByRole('button', { name: 'Continue to import', exact: true }).click()
  await page.getByRole('button', { name: 'Import 3 items' }).click()
  await page.getByRole('link', { name: 'View BoQ' }).click()
  await expect(page.getByText('₦10,900,000 · 3 items')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Site preparation · ₦7.5m' })).toBeVisible()
})
