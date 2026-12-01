import { addUnbaselinedProject, itemSheet, openCostsTab } from '../support/costs'
import { setRole } from '../support/fixtures'
import { expect, PROJECT_NAMES, projectOf, test, toastOf } from '../support/projects'
import { rpc } from '../support/site-diary-feed'

// Gaps the click-through couldn't reach (PR 3 review): Undo after the item's material was
// archived, an admin keeping the original budget, price history past its first page, and a
// company-limited admin who can't change shared materials (decision B).

type Option = { id: string; name: string }

test("Undo brings a removed item back without its material once that's archived, and says so", async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('owner')
  const lekki = projectOf(fixture, PROJECT_NAMES.lekki)
  await openCostsTab(page, lekki, PROJECT_NAMES.lekki, 'boq')
  const diesel = (
    await rpc<{ items: Option[] }>(page, 'projects/materials/options', { search: 'Diesel' })
  ).items[0]
  const project = await rpc<{ phases: { id: string; phase: string }[] }>(page, 'projects/get', {
    id: lekki,
  })
  const phaseId = project.phases.find((p) => p.phase === 'site_prep')?.id
  await rpc(page, 'projects/boq/addItem', {
    projectId: lekki,
    phaseId,
    description: 'Diesel for the generator',
    unit: 'litre',
    quantity: '500',
    rate: '1200',
    materialId: diesel?.id,
  })
  await page.reload()

  await page.getByRole('button', { name: /Diesel for the generator/ }).click()
  await itemSheet(page, 'Edit BoQ item').getByRole('button', { name: 'Remove item' }).click()
  await expect(toastOf(page, 'Item removed')).toBeVisible()
  await rpc(page, 'projects/materials/archive', { id: diesel?.id })
  await page.getByRole('button', { name: 'Undo' }).click()

  await expect(toastOf(page, "Item restored without Diesel: it's archived.")).toBeVisible()
  await expect(page.getByRole('button', { name: /Diesel for the generator/ })).toBeVisible()
  await expect(page.getByRole('region', { name: 'BoQ' }).getByText('Material: Diesel')).toHaveCount(
    0,
  )
})

test('an admin keeps the original budget of a project that started before its BoQ', async ({
  fixture,
  signIn,
}) => {
  const ikoyi = addUnbaselinedProject(fixture.organizationId)
  setRole(fixture.members.finance.email, 'admin')
  const page = await signIn('finance')
  await openCostsTab(page, ikoyi.projectId, ikoyi.name, 'budget')
  await page.getByRole('button', { name: 'Keep as original budget' }).click()
  await page
    .getByRole('alertdialog', { name: 'Keep ₦1,250,000,000 as the original budget?' })
    .getByRole('button', { name: 'Keep as original budget' })
    .click()
  await expect(toastOf(page, 'Original budget kept')).toBeVisible()
  await expect(page.getByText(/Original budget kept .* by Aisha Bello/)).toBeVisible()
})

test("a material's price history pages past its first ten prices", async ({ signIn }) => {
  const page = await signIn('owner')
  await page.goto('/material-rates?q=Cement')
  const cement = (
    await rpc<{ items: Option[] }>(page, 'projects/materials/options', { search: 'Cement 42.5R' })
  ).items[0]
  // Seven quotes and one withdrawn rate in the seed: three more make eleven.
  for (const rate of ['9900', '10000', '10100']) {
    await rpc(page, 'projects/rates/add', {
      materialId: cement?.id,
      rate,
      rateOn: '2026-01-05',
      supplierName: 'BUA Distributors',
    })
  }
  await page.goto(`/material-rates?material=${cement?.id}`)
  const history = page
    .getByRole('dialog', { name: 'Cement 42.5R' })
    .getByRole('region', { name: 'Price history' })
  await expect(history.getByText('1–10 of 11')).toBeVisible()
  await history.getByRole('button', { name: 'Next' }).click()
  await expect(history.getByText('11–11 of 11')).toBeVisible()
  await expect(history.getByRole('listitem')).toHaveCount(1)
})

test('a company-limited admin reads shared materials but cannot change them', async ({
  fixture,
  signIn,
}) => {
  setRole(fixture.members.limited.email, 'admin')
  const page = await signIn('limited')
  await page.goto('/material-rates?q=Cement')
  await page
    .getByRole('button', { name: /^Cement 42\.5R/ })
    .first()
    .click()
  const sheet = page.getByRole('dialog', { name: 'Cement 42.5R' })
  await expect(sheet.getByRole('region', { name: 'Effect on projects' })).toContainText(
    PROJECT_NAMES.victoria,
  )
  await expect(sheet.getByRole('button', { name: /^Withdraw/ })).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'More actions' })).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'Add quote' })).toBeVisible()
})
