import { expect, test, visible } from '../support/sales'

// J-FIN-09 (Payments slice 1), the plans part: the owner sets up the payment plans Sales offers.
// Collection accounts join this spec with Payments slice 2.

test.setTimeout(120_000)

const NAME = '18-month instalment'

test('the owner creates, edits, defaults, retires (with Undo) and deletes a payment plan', async ({
  signIn,
}) => {
  const page = await signIn('owner')
  await page.goto('/settings/payment-plans')
  await expect(page.getByRole('heading', { name: 'Payment plans', level: 1 })).toBeVisible()

  // New plan: whole months only, said next to the field; what was typed stays.
  await visible(page, 'New plan').click()
  const sheet = page.getByRole('dialog', { name: 'New plan' })
  await sheet.getByLabel('Name', { exact: true }).fill(NAME)
  await sheet.getByLabel('Deposit at least', { exact: true }).fill('25')
  await sheet.getByLabel('Months, up to', { exact: true }).fill('1.5')
  await sheet.getByRole('button', { name: 'Create plan' }).click()
  await expect(sheet.getByText('Enter whole months, from 0 to 120')).toBeVisible()
  await expect(sheet.getByLabel('Name', { exact: true })).toHaveValue(NAME)
  await sheet.getByLabel('Months, up to', { exact: true }).fill('18')
  await sheet.getByRole('button', { name: 'Create plan' }).click()
  await expect(page.getByText(`${NAME} created`)).toBeVisible()
  await expect(sheet).toBeHidden()
  const plan = page.getByRole('button', { name: NAME, exact: true })
  await expect(plan).toBeVisible()
  await expect(page.getByText('Up to 18 months').first()).toBeVisible()

  // Edit: a price change for this plan.
  await plan.click()
  const edit = page.getByRole('dialog', { name: NAME })
  await edit.getByLabel('Price change', { exact: true }).fill('5')
  await edit.getByRole('button', { name: 'Save plan' }).click()
  await expect(
    page.getByText(`${NAME} saved. New subscriptions use it; existing ones don't change.`),
  ).toBeVisible()
  await expect(page.getByText('+5%').first()).toBeVisible()

  // Retire, then Undo puts it back.
  const menu = page.getByRole('button', { name: `Actions for ${NAME}` })
  await menu.click()
  await page.getByRole('menuitem', { name: 'Retire' }).click()
  await expect(page.getByText(`${NAME} retired`)).toBeVisible()
  await expect(plan).toBeHidden()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText(`${NAME} restored`)).toBeVisible()
  await expect(plan).toBeVisible()

  // Make default from the row's menu; the default can't be retired until another is.
  await menu.click()
  await page.getByRole('menuitem', { name: 'Make default' }).click()
  await expect(page.getByText(`${NAME} is the default plan`)).toBeVisible()
  await menu.click()
  await page.getByRole('menuitem', { name: 'Retire' }).click()
  await expect(page.getByText(`${NAME} is the default. Pick another default first.`)).toBeVisible()

  // Unused, so it can go for good, after asking (once another plan is the default).
  await page.getByRole('button', { name: 'Actions for Outright' }).click()
  await page.getByRole('menuitem', { name: 'Make default' }).click()
  await expect(page.getByText('Outright is the default plan')).toBeVisible()
  await menu.click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const confirm = page.getByRole('alertdialog', { name: `Delete ${NAME}?` })
  await expect(confirm.getByText('No subscription has used it, so it goes for good.')).toBeVisible()
  await confirm.getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText(`${NAME} deleted`)).toBeVisible()
  await expect(plan).toBeHidden()
})

test("Grace, without Settings, can't open Payment plans", async ({ signIn }) => {
  // Grace has no Settings: the page isn't hers, whatever the address.
  const grace = await signIn('sales')
  await grace.goto('/settings/payment-plans')
  await expect(grace.getByRole('heading', { name: 'Payment plans', level: 1 })).toHaveCount(0)
})

test('an Auditor reads Payment plans: no New plan, no menus, no sheet', async ({ signIn }) => {
  const page = await signIn('auditor')
  await page.goto('/settings/payment-plans')
  await expect(page.getByRole('heading', { name: 'Payment plans', level: 1 })).toBeVisible()
  await expect(page.getByText('Only owners and admins change payment plans.')).toBeVisible()
  await expect(page.getByText('Outright', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'New plan' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Actions for / })).toHaveCount(0)
  await page.goto('/settings/payment-plans?plan=new')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('the plan sheet tabs through name, deposit, months and price change in order', async ({
  signIn,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Tab order is checked with a keyboard')
  const page = await signIn('owner')
  await page.goto('/settings/payment-plans?plan=new')
  const sheet = page.getByRole('dialog', { name: 'New plan' })
  await expect(sheet.getByLabel('Name', { exact: true })).toBeFocused()
  for (const label of ['Deposit at least', 'Months, up to', 'Price change']) {
    await page.keyboard.press('Tab')
    await expect(sheet.getByLabel(label, { exact: true })).toBeFocused()
  }
})
