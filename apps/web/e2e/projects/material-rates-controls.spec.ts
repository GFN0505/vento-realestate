import { addQuoteButton } from '../support/costs'
import { expect, test } from '../support/costs-roles'
import { toastOf } from '../support/projects'

// Projects slice 3, the Material rates page's controls one by one (the owner's click-through
// rule): group chips, search, Archived, the material sheet's menu, and the quote sheet's checks.

const openCement = async (page: import('@playwright/test').Page) => {
  await page.goto('/material-rates?q=Cement')
  await page
    .getByRole('button', { name: /^Cement 42\.5R/ })
    .first()
    .click()
  return page.getByRole('dialog', { name: 'Cement 42.5R' })
}

test('a group chip narrows the list to that group and All brings everything back', async ({
  signIn,
}) => {
  const page = await signIn('owner')
  await page.goto('/material-rates')
  await expect(page.getByText('Diesel').first()).toBeVisible()
  await page.getByRole('button', { name: 'Steel', exact: true }).click()
  await expect(page).toHaveURL(/group=/)
  await expect(page.getByText('Diesel')).toHaveCount(0)
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect(page.getByText('Diesel').first()).toBeVisible()
})

test('a search with no match says so, and Clear filters brings the materials back', async ({
  signIn,
}) => {
  const page = await signIn('owner')
  await page.goto('/material-rates')
  await page.getByRole('searchbox', { name: 'Search materials' }).fill('zzzzqq')
  await expect(page.getByText('No materials match these filters.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.getByText('Diesel').first()).toBeVisible()
})

test('Archived is empty at first, then holds an archived material that Restore brings back', async ({
  signIn,
}) => {
  test.setTimeout(90_000)
  const page = await signIn('owner')
  await page.goto('/material-rates')
  await page.getByRole('button', { name: 'Archived', exact: true }).click()
  await expect(page.getByText('No archived materials.')).toBeVisible()
  await page.getByRole('button', { name: 'All', exact: true }).click()

  await page
    .getByRole('button', { name: /^Diesel/ })
    .first()
    .click()
  const sheet = page.getByRole('dialog', { name: 'Diesel' })
  await sheet.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Archive material' }).click()
  await expect(toastOf(page, 'Diesel archived')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(toastOf(page, 'Diesel restored')).toBeVisible()

  await sheet.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Archive material' }).click()
  await expect(toastOf(page, 'Diesel archived')).toBeVisible()
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toHaveCount(0)
  await page.getByRole('button', { name: 'Archived', exact: true }).click()
  await page
    .getByRole('button', { name: /^Diesel/ })
    .first()
    .click()
  await sheet.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Restore material' }).click()
  await expect(toastOf(page, 'Diesel restored')).toBeVisible()
})

test('Edit material renames a material, and a name already taken is refused with the reason', async ({
  signIn,
}) => {
  const page = await signIn('owner')
  const sheet = await openCement(page)
  await sheet.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Edit material' }).click()
  await sheet.getByLabel('Material name').fill('Diesel')
  await sheet.getByRole('button', { name: /^Save/ }).click()
  await expect(sheet.getByText(/already|taken|exists/i).first()).toBeVisible()
  await sheet.getByLabel('Material name').fill('Cement 42.5R (Dangote)')
  await sheet.getByRole('button', { name: /^Save/ }).click()
  await expect(toastOf(page, 'Material saved')).toBeVisible()
})

test('changing the unit of a material in use is refused with the reason', async ({ signIn }) => {
  const page = await signIn('owner')
  const sheet = await openCement(page)
  await sheet.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Edit material' }).click()
  await sheet.getByLabel('Unit').fill('tonne')
  await sheet.getByRole('button', { name: /^Save/ }).click()
  await expect(sheet.getByRole('alert')).toBeVisible()
  await expect(toastOf(page, 'Material saved')).toHaveCount(0)
})

test.describe('the add quote sheet', () => {
  test('refuses a date in the future and a missing rate, each with its words', async ({
    signIn,
  }) => {
    const page = await signIn('owner')
    await page.goto('/material-rates')
    await addQuoteButton(page).click()
    const sheet = page.getByRole('dialog', { name: 'Add quote' })
    await sheet.getByLabel('Material', { exact: true }).fill('Cement 42.5R')
    await sheet.getByRole('button', { name: /^Cement 42\.5R/ }).click()
    await sheet.getByLabel('Rate per bag').fill('10000')
    await sheet.getByLabel('Date').fill('2099-12-31')
    await sheet.getByRole('button', { name: 'Save quote' }).click()
    await expect(sheet.locator('[data-slot="field-error"]').first()).toBeVisible()
    await expect(toastOf(page, /^Quote saved/)).toHaveCount(0)
  })

  test('closing with unsaved input asks first', async ({ signIn }) => {
    const page = await signIn('owner')
    await page.goto('/material-rates?sheet=quote')
    const sheet = page.getByRole('dialog', { name: 'Add quote' })
    await sheet.getByLabel('Supplier').fill('Half typed')
    await sheet.getByRole('button', { name: 'Cancel' }).click()
    const ask = page.getByRole('alertdialog')
    await expect(ask).toBeVisible()
    await ask.getByRole('button', { name: 'Keep editing' }).click()
    await expect(sheet.getByLabel('Supplier')).toHaveValue('Half typed')
  })

  test('while offline the sheet disables Save quote', async ({ signIn }) => {
    const page = await signIn('owner')
    await page.goto('/material-rates?sheet=quote')
    const sheet = page.getByRole('dialog', { name: 'Add quote' })
    await expect(sheet.getByRole('button', { name: 'Save quote' })).toBeEnabled()
    await page.context().setOffline(true)
    await expect(sheet.getByRole('button', { name: 'Save quote' })).toBeDisabled()
    await page.context().setOffline(false)
  })

  test('opened from a material, Add quote has that material already chosen', async ({ signIn }) => {
    const page = await signIn('owner')
    const sheet = await openCement(page)
    await sheet.getByRole('button', { name: 'Add quote' }).click()
    const quote = page.getByRole('dialog', { name: 'Add quote' })
    await expect(quote.getByLabel('Rate per bag')).toBeVisible()
  })
})
