import { addUnbaselinedProject, itemSheet, openCostsTab } from '../support/costs'
import { expect, PROJECT_NAMES, projectOf, test, toastOf } from '../support/projects'

// Projects slice 3: Budget vs actual. The seeded numbers and "Revised from"; Keep as original
// budget on a project that started before its BoQ (owners and admins only, decision 0035); and
// Start construction keeping the BoQ as the original, so a later edit reads "Revised from".

test("shows each phase's budget against its original, and says why committed and actual are ₦0", async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('owner')
  const victoria = projectOf(fixture, PROJECT_NAMES.victoria)
  await openCostsTab(page, victoria, PROJECT_NAMES.victoria, 'budget')

  const tab = page.getByRole('region', { name: 'Budget vs actual' })
  await expect(tab.getByText('₦0 of ₦3,100,000,000 · ₦0 committed')).toBeVisible()
  await expect(tab.getByText(/Revised from ₦3,050,000,000/)).toBeVisible()
  const superstructure = tab.getByRole('listitem').filter({ hasText: 'Superstructure' })
  await expect(superstructure).toContainText('₦0 of ₦930,000,000')
  await expect(superstructure).toContainText('Original ₦880,000,000')
  // Purchasing is available here (slice 4), with nothing ordered yet.
  await expect(
    tab.getByText('No spending yet. Bars fill as deliveries are recorded.'),
  ).toBeVisible()
  // Already kept: no banner.
  await expect(page.getByRole('button', { name: 'Keep as original budget' })).toHaveCount(0)
})

test('an owner keeps the BoQ as the original budget of a project that started before it', async ({
  fixture,
  signIn,
}) => {
  const ikoyi = addUnbaselinedProject(fixture.organizationId)
  const pm = await signIn('pm')
  await openCostsTab(pm, ikoyi.projectId, ikoyi.name, 'budget')
  await expect(pm.getByText(/started construction before it had a BoQ/)).toBeVisible()
  await expect(pm.getByText(/Ask an owner or admin/)).toBeVisible()
  await expect(pm.getByRole('button', { name: 'Keep as original budget' })).toHaveCount(0)

  const page = await signIn('owner')
  await openCostsTab(page, ikoyi.projectId, ikoyi.name, 'budget')
  await page.getByRole('button', { name: 'Keep as original budget' }).click()
  const confirm = page.getByRole('alertdialog', {
    name: 'Keep ₦1,250,000,000 as the original budget?',
  })
  await expect(confirm).toContainText("It can't be changed later.")
  await confirm.getByRole('button', { name: 'Keep as original budget' }).click()

  await expect(toastOf(page, 'Original budget kept')).toBeVisible()
  await expect(page.getByText(/started construction before it had a BoQ/)).toHaveCount(0)
  // Just kept, there's nothing to supersede, so no card: the line under the bars says who and when.
  await expect(page.getByText(/Original budget kept .* by /)).toBeVisible()
})

test('Start construction keeps the BoQ as the original budget, and an edit then reads "Revised from"', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('owner')
  const abuja = projectOf(fixture, PROJECT_NAMES.abuja)
  await page.goto(`/projects/${abuja}`)
  await expect(page.getByRole('heading', { name: PROJECT_NAMES.abuja, level: 1 })).toBeVisible()
  for (const step of ['Mark approved', 'Start construction']) {
    await page.getByRole('button', { name: step }).locator('visible=true').first().click()
    await expect(page.getByRole('button', { name: step })).toHaveCount(0)
  }

  await openCostsTab(page, abuja, PROJECT_NAMES.abuja, 'budget')
  await expect(page.getByText(/Original budget kept/)).toBeVisible()
  await expect(page.getByText(/Revised from/)).toHaveCount(0)

  await openCostsTab(page, abuja, PROJECT_NAMES.abuja, 'boq')
  await page
    .getByRole('button', { name: /^Cement/ })
    .first()
    .click()
  const edit = itemSheet(page, 'Edit BoQ item')
  const quantity = edit.getByLabel('Quantity')
  await quantity.fill(`${Number(await quantity.inputValue()) + 100}`)
  await edit.getByRole('button', { name: 'Save item' }).click()
  await expect(toastOf(page, 'Item saved')).toBeVisible()

  await openCostsTab(page, abuja, PROJECT_NAMES.abuja, 'budget')
  await expect(page.getByText(/Revised from ₦420,000,000/)).toBeVisible()
})

test("the projects list shows each project's budget, and a dash without a BoQ", async ({
  signIn,
}) => {
  const page = await signIn('owner')
  await page.goto('/projects')
  const victoria = page
    .getByRole('row')
    .or(page.getByRole('listitem'))
    .filter({ hasText: PROJECT_NAMES.victoria })
  await expect(victoria).toContainText('₦3.1bn')
  await expect(
    page.getByRole('row').or(page.getByRole('listitem')).filter({ hasText: PROJECT_NAMES.lekki }),
  ).not.toContainText('₦')
})
