import { addQuoteButton } from '../support/costs'
import { notAskRow } from '../support/not-ask-row'
import { expect, PROJECT_NAMES, test, toastOf } from '../support/projects'
import { test as diaryTest } from '../support/site-diary-feed'

// Projects slice 3: the Material rates library. Add a quote for a new material created inline;
// a material's price history and its effect on projects; withdraw a wrong rate with a reason and
// Undo; and Halima, limited to one project, sees every material but only her project's effect.

test('adds a quote for a new material, created inline', async ({ signIn }) => {
  const page = await signIn('pm')
  await page.goto('/material-rates')
  await expect(page.getByRole('heading', { name: 'Material rates', level: 1 })).toBeVisible()
  await expect(page.getByText('Cement 42.5R').first()).toBeVisible()

  await addQuoteButton(page).click()
  const sheet = page.getByRole('dialog', { name: 'Add quote' })
  await sheet.getByLabel('Material', { exact: true }).fill('Binding wire')
  await sheet.getByRole('button', { name: 'Create material Binding wire' }).click()
  await sheet.getByLabel('Unit').fill('roll')
  await sheet.getByLabel('Group').selectOption({ label: 'Steel' })
  await sheet.getByRole('button', { name: 'Create material' }).click()
  await expect(sheet.getByText('Binding wire · per roll')).toBeVisible()
  await sheet.getByRole('button', { name: 'Save quote' }).click()
  await expect(sheet.getByText('Enter the rate')).toBeVisible()
  await sheet.getByLabel('Rate per roll').fill('18500')
  await sheet.getByRole('button', { name: 'Save quote' }).click()

  await expect(toastOf(page, 'Quote saved · Binding wire ₦18,500')).toBeVisible()
  await page.getByRole('button', { name: 'Steel', exact: true }).click()
  const row = page.getByRole('button', { name: 'Binding wire' }).locator('visible=true')
  await expect(row).toBeVisible()
  // Its row (or card) says where the price came from: "Entered", with no supplier.
  await expect(
    page
      .getByRole('row')
      .or(page.getByRole('listitem'))
      .filter({ hasText: 'Binding wire' })
      .filter({ hasText: 'Entered' })
      .first(),
  ).toBeVisible()
})

test("shows a material's price history and its effect on each project", async ({ signIn }) => {
  const page = await signIn('owner')
  await page.goto('/material-rates?q=Cement')
  await page
    .getByRole('button', { name: /^Cement 42\.5R/ })
    .first()
    .click()
  const sheet = page.getByRole('dialog', { name: 'Cement 42.5R' })
  await expect(sheet.getByText('₦9,800').first()).toBeVisible()
  await expect(sheet.getByText('↑ 14.0%')).toBeVisible()
  const history = sheet.getByRole('region', { name: 'Price history' })
  await expect(history.getByText(/Withdrawn by .*: Typed 98,000 for 9,800/)).toBeVisible()
  const effect = sheet.getByRole('region', { name: 'Effect on projects' })
  await expect(
    effect.getByRole('listitem').filter({ hasText: PROJECT_NAMES.victoria }),
  ).toContainText("over BoQ at today's rate")
})

test('withdraws a wrong rate with a reason, and Undo brings it back', async ({ signIn }) => {
  const page = await signIn('pm')
  await page.goto('/material-rates?q=Cement')
  await page
    .getByRole('button', { name: /^Cement 42\.5R/ })
    .first()
    .click()
  const sheet = page.getByRole('dialog', { name: 'Cement 42.5R' })
  const history = sheet.getByRole('region', { name: 'Price history' })
  await history.getByRole('button', { name: /^Withdraw ₦9,800/ }).click()

  const dialog = page.getByRole('alertdialog', { name: /^Withdraw ₦9,800/ })
  await dialog.getByRole('button', { name: 'Withdraw rate' }).click()
  await expect(dialog.getByText('Say why, e.g. typed 98,000 for 9,800')).toBeVisible()
  await dialog.getByLabel('Reason').fill('Quote expired before we ordered')
  await dialog.getByRole('button', { name: 'Withdraw rate' }).click()

  await expect(toastOf(page, 'Rate withdrawn')).toBeVisible()
  await expect(history.getByText(/Quote expired before we ordered/)).toBeVisible()
  await expect(sheet.getByText('₦9,600').first()).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(toastOf(page, 'Rate restored')).toBeVisible()
  await expect(history.getByText(/Quote expired before we ordered/)).toHaveCount(0)
})

diaryTest(
  'Halima sees every material, the effect only on her project, and no way to change shared rates',
  async ({ signIn }) => {
    const page = await signIn('engineer')
    await page.goto('/material-rates?q=Cement')
    await page
      .getByRole('button', { name: /^Cement 42\.5R/ })
      .first()
      .click()
    const sheet = page.getByRole('dialog', { name: 'Cement 42.5R' })
    const effect = sheet.getByRole('region', { name: 'Effect on projects' })
    await expect(effect.getByRole('listitem')).toHaveCount(1)
    await expect(effect).toContainText(PROJECT_NAMES.victoria)
    await expect(sheet.getByRole('button', { name: /^Withdraw/ })).toHaveCount(0)
    await expect(sheet.getByRole('button', { name: 'More actions' })).toHaveCount(0)
    await expect(sheet.getByRole('button', { name: 'Add quote' })).toBeVisible()
  },
)

test('finds a material from ⌘K and opens its sheet', async ({ signIn }) => {
  const page = await signIn('owner')
  await page.goto('/projects')
  await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+K')
  await page.getByPlaceholder('Type a page or action').fill('Cement')
  await page
    .getByRole('option', { name: /Cement 42\.5R/ })
    .filter(notAskRow)
    .click()
  await expect(page).toHaveURL(/\/material-rates\?material=/)
  await expect(page.getByRole('dialog', { name: 'Cement 42.5R' })).toBeVisible()
})
