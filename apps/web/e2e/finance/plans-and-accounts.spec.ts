import { test as receipts } from '../support/receipts'
import { expect, test, visible } from '../support/sales'

// J-FIN-09 (Payments slice 1), the plans part: the owner sets up the payment plans Sales offers.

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
  await expect(page.getByText('Only owners and admins change the plans below.')).toBeVisible()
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

// J-FIN-09, the accounts part (payments slice 2): Aisha adds the account buyers pay into, the
// NUBAN is checked, archive offers Undo, and an archived account can be restored. Since B7 the
// account waits for the Owner to show it (bank-account-approval.spec.ts has the approval).
receipts.describe('bank accounts', () => {
  receipts('Aisha adds an account, archives it (with Undo) and restores it', async ({ signIn }) => {
    const page = await signIn('finance')
    await page.goto('/finance/bank-accounts')
    await expect(page.getByRole('heading', { name: 'Bank accounts', level: 1 })).toBeVisible()
    await expect(page.getByText('Wema Bank').first()).toBeVisible()

    await visible(page, 'Add account').click()
    const sheet = page.getByRole('dialog', { name: 'Add account' })
    await sheet.getByLabel('Company').selectOption({ label: 'Victoria Gardens Dev. Ltd' })
    await sheet.getByLabel('Bank', { exact: true }).selectOption({ label: 'Guaranty Trust Bank' })
    await sheet.getByLabel('Account name').fill('Victoria Gardens Dev. Ltd – Deposits')
    await sheet.getByLabel('Account number').fill('01234')
    await sheet.getByRole('button', { name: 'Send for approval' }).click()
    await expect(sheet.getByText('A Nigerian account number has 10 digits.')).toBeVisible()
    await expect(sheet.getByLabel('Account number')).toBeFocused()
    await sheet.getByLabel('Account number').fill('0234567891')
    // Shown on letters, so it waits for the Owner (B7, decision 0098): added hidden meanwhile.
    await expect(sheet.getByText("Needs the Owner's approval")).toBeVisible()
    await sheet.getByRole('button', { name: 'Send for approval' }).click()
    const why = page.getByRole('dialog').filter({ has: page.getByLabel('Why?') })
    await why.getByLabel('Why?').fill('Deposits go to a separate account')
    await why.getByRole('button', { name: /^Send/ }).click()
    await expect(page.getByText(/Guaranty Trust Bank ··7891 added · sent to/)).toBeVisible()
    await expect(page.getByText('0234567891')).toBeVisible()

    const menu = page.getByRole('button', { name: /^Actions for Guaranty Trust Bank/ })
    await menu.click()
    await page.getByRole('menuitem', { name: 'Archive' }).click()
    await expect(page.getByText(/Guaranty Trust Bank ··7891 archived/)).toBeVisible()
    await expect(page.getByText('0234567891')).toBeHidden()
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByText('0234567891')).toBeVisible()

    await menu.click()
    await page.getByRole('menuitem', { name: 'Archive' }).click()
    await page
      .getByRole('radio', { name: 'Archived' })
      .or(page.getByRole('button', { name: 'Archived' }))
      .first()
      .click()
    await expect(page.getByText('0234567891')).toBeVisible()
    await menu.click()
    await page.getByRole('menuitem', { name: 'Restore' }).click()
    await expect(page.getByText(/Guaranty Trust Bank ··7891 restored/)).toBeVisible()
  })
})
