import { addItemButton, itemSheet, openCostsTab } from '../support/costs'
import { setRole } from '../support/fixtures'
import { expect, PROJECT_NAMES, projectOf, test, toastOf } from '../support/projects'

// Projects slice 3: a project's BoQ (J-PRJ-01 step 3, by hand). Add, edit, move and remove items
// with Undo; a new quote shows beside the BoQ rate and never changes it; a material in another
// unit is refused; and a viewer can only read.

test('adds, edits, moves and removes a BoQ item, and Undo brings it back', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const lekki = projectOf(fixture, PROJECT_NAMES.lekki)
  await openCostsTab(page, lekki, PROJECT_NAMES.lekki, 'boq')
  await expect(page.getByText(/^No BoQ yet\./)).toBeVisible()

  await addItemButton(page).click()
  const add = itemSheet(page, 'Add BoQ item')
  await add.getByLabel('Phase').selectOption({ label: 'Substructure' })
  await add.getByLabel('Description').fill('Blinding concrete under footings')
  await add.getByLabel('Unit').fill('m³')
  await add.getByLabel('Quantity').fill('120')
  await add.getByLabel('Rate per m³').fill('85000')
  await expect(add.getByText('120 × ₦85,000 = ₦10,200,000')).toBeVisible()
  await add.getByRole('button', { name: 'Save item' }).click()
  await expect(toastOf(page, 'Item added')).toBeVisible()
  await expect(page.getByText('₦10,200,000 · 1 item')).toBeVisible()

  await page.getByRole('button', { name: /Blinding concrete under footings/ }).click()
  const edit = itemSheet(page, 'Edit BoQ item')
  await edit.getByLabel('Quantity').fill('150')
  await edit.getByLabel('Phase').selectOption({ label: 'Superstructure' })
  await edit.getByRole('button', { name: 'Save item' }).click()
  await expect(toastOf(page, 'Item saved')).toBeVisible()
  await expect(page.getByText('₦12,750,000 · 1 item')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Superstructure · ₦12.8m' })).toBeVisible()

  await page.getByRole('button', { name: /Blinding concrete under footings/ }).click()
  await itemSheet(page, 'Edit BoQ item').getByRole('button', { name: 'Remove item' }).click()
  await expect(page.getByText(/^No BoQ yet\./)).toBeVisible()
  await expect(toastOf(page, 'Item removed')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(toastOf(page, 'Item restored')).toBeVisible()
  await expect(page.getByText('₦12,750,000 · 1 item')).toBeVisible()
})

test("shows a new quote beside the BoQ rate and in At today's rates, and never changes the BoQ", async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const victoria = projectOf(fixture, PROJECT_NAMES.victoria)
  await openCostsTab(page, victoria, PROJECT_NAMES.victoria, 'boq', '&q=Cement%20for%20columns')
  const summary = page.getByText('₦3,100,000,000 · ', { exact: false }).first()
  await expect(summary).toBeVisible()
  await expect(page.getByText(/^At today's rates: \+₦/)).toBeVisible()
  await expect(page.getByText('₦9,800 · ↑ 14.0% since BoQ').first()).toBeVisible()

  await page.goto('/material-rates?sheet=quote')
  const quote = page.getByRole('dialog', { name: 'Add quote' })
  await quote.getByLabel('Material').fill('Cement 42.5R')
  await quote.getByRole('button', { name: /^Cement 42\.5R/ }).click()
  await quote.getByLabel('Rate per bag').fill('10320')
  await quote.getByLabel('Supplier').fill('BUA Distributors')
  await quote.getByRole('button', { name: 'Save quote' }).click()
  await expect(toastOf(page, 'Quote saved · Cement 42.5R ₦10,320')).toBeVisible()

  await openCostsTab(page, victoria, PROJECT_NAMES.victoria, 'boq', '&q=Cement%20for%20columns')
  await expect(page.getByText('₦10,320 · ↑ 20.0% since BoQ').first()).toBeVisible()
  await expect(page.getByText('₦3,100,000,000 · ', { exact: false }).first()).toBeVisible()
})

test('refuses a material priced in another unit', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  const lekki = projectOf(fixture, PROJECT_NAMES.lekki)
  await openCostsTab(page, lekki, PROJECT_NAMES.lekki, 'boq', '&item=new')
  const add = itemSheet(page, 'Add BoQ item')
  await add.getByLabel('Description').fill('Cement for blinding')
  await add.getByLabel('Material', { exact: true }).fill('Cement 42.5R')
  await add.getByRole('button', { name: /^Cement 42\.5R/ }).click()
  // Picking it fills the empty unit with the material's.
  await expect(add.getByLabel('Unit')).toHaveValue('bag')
  await add.getByLabel('Unit').fill('tonne')
  await add.getByLabel('Quantity').fill('40')
  await add.getByLabel('Rate per tonne').fill('172000')
  await add.getByRole('button', { name: 'Save item' }).click()

  await expect(
    add.getByText('Cement 42.5R is priced per bag; this item is in tonne.'),
  ).toBeVisible()
  await expect(page.getByText(/^No BoQ yet\./)).toBeVisible()
})

test('a viewer reads the BoQ but has no way to change it', async ({ fixture, signIn }) => {
  setRole(fixture.members.sales.email, 'viewer')
  const page = await signIn('sales')
  const victoria = projectOf(fixture, PROJECT_NAMES.victoria)
  await openCostsTab(page, victoria, PROJECT_NAMES.victoria, 'boq', '&item=new')

  await expect(page.getByText('₦3,100,000,000 · ', { exact: false }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add item' })).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Add BoQ item' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Cement for columns/ })).toHaveCount(0)
})

test('phase totals and amounts fit their column at 1280 px, never clipped', async ({
  fixture,
  signIn,
  isMobile,
}) => {
  test.skip(isMobile, 'Phones show cards, not the table')
  const page = await signIn('owner')
  await page.setViewportSize({ width: 1280, height: 900 })
  const victoria = projectOf(fixture, PROJECT_NAMES.victoria)
  await openCostsTab(page, victoria, PROJECT_NAMES.victoria, 'boq', '&q=Provisional')
  const table = page.getByRole('table', { name: 'Bill of quantities' })
  await expect(table.getByRole('rowheader').first()).toBeVisible()
  const clipped = await table.evaluate((t) =>
    [...t.querySelectorAll('tbody tr td:last-child')]
      .filter((cell) => cell.scrollWidth > cell.clientWidth)
      .map((cell) => cell.textContent),
  )
  expect(clipped).toEqual([])
})
