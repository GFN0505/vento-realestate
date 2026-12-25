import { itemSheet } from '../support/costs'
import { expect, test } from '../support/costs-roles'
import { setRole } from '../support/fixtures'
import { notAskRow } from '../support/not-ask-row'
import { PROJECT_NAMES, projectOf } from '../support/projects'

// Projects slice 3, ⌘K and the Plan tab's weights note (the owner's click-through rule).

test.setTimeout(120_000)

// The palette's rows carry an "Early access" badge in their name, so match the start of it.
type Page = import('@playwright/test').Page
async function runCommand(page: Page, name: string) {
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  await page.getByRole('option', { name: new RegExp(`^${name}`) }).click()
}

test('Go to Material rates opens the page', async ({ signIn }) => {
  const page = await signIn('owner')
  await runCommand(page, 'Go to Material rates')
  await expect(page).toHaveURL(/\/material-rates/)
  await expect(page.getByRole('heading', { name: 'Material rates', level: 1 })).toBeVisible()
})

test('Add quote opens the quote sheet over the Material rates page', async ({ signIn }) => {
  const page = await signIn('pm')
  await runCommand(page, 'Add quote')
  await expect(page).toHaveURL(/\/material-rates\?.*sheet=quote/)
  await expect(page.getByRole('dialog', { name: 'Add quote' })).toBeVisible()
})

test("Add BoQ item on a project's page opens the item sheet on that project's BoQ", async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await page.goto(`/projects/${projectOf(fixture, PROJECT_NAMES.lekki)}`)
  await expect(page.getByRole('heading', { name: PROJECT_NAMES.lekki, level: 1 })).toBeVisible()
  await runCommand(page, 'Add BoQ item')
  await expect(itemSheet(page, 'Add BoQ item')).toBeVisible()
  await expect(page).toHaveURL(/tab=boq/)
})

test('a viewer is offered neither Add quote nor Add BoQ item', async ({ fixture, signIn }) => {
  setRole(fixture.members.sales.email, 'viewer')
  const page = await signIn('sales')
  await page.goto(`/projects/${projectOf(fixture, PROJECT_NAMES.victoria)}`)
  await expect(page.getByRole('heading', { name: PROJECT_NAMES.victoria, level: 1 })).toBeVisible()
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  await page.getByPlaceholder('Type a page or action').fill('Material')
  await expect(
    page.getByRole('option', { name: /^Go to Material rates/ }).filter(notAskRow),
  ).toBeVisible()
  await expect(page.getByRole('option', { name: /Add quote/ }).filter(notAskRow)).toHaveCount(0)
  await expect(page.getByRole('option', { name: /Add BoQ item/ }).filter(notAskRow)).toHaveCount(0)
})

test('searching a material by name in ⌘K finds it (Materials found)', async ({ signIn }) => {
  const page = await signIn('owner')
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  await page.getByPlaceholder('Type a page or action').fill('Diesel')
  await expect(page.getByRole('option', { name: /Diesel/ }).filter(notAskRow)).toBeVisible()
})

test('Plan & milestones says which phases have no BoQ items once the first item sets the weights', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const lekki = projectOf(fixture, PROJECT_NAMES.lekki)
  await page.goto(`/projects/${lekki}`)
  await expect(page.getByText(/BoQ items, so/)).toHaveCount(0)
  await page.goto(`/projects/${lekki}?tab=boq&item=new`)
  const add = itemSheet(page, 'Add BoQ item')
  await add.getByLabel('Phase').selectOption({ label: 'Substructure' })
  await add.getByLabel('Description').fill('Blinding concrete')
  await add.getByLabel('Unit').fill('m³')
  await add.getByLabel('Quantity').fill('10')
  await add.getByLabel('Rate per m³').fill('85000')
  await add.getByRole('button', { name: 'Save item' }).click()
  await expect(page.getByText('₦850,000 · 1 item')).toBeVisible()
  await page.goto(`/projects/${lekki}`)
  await expect(
    page.getByText(/have no BoQ items, so they don't count towards progress\./),
  ).toBeVisible()
})
