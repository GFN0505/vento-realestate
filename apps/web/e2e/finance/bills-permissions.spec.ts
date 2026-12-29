import { checked, expect, openBill, test } from '../support/bills'

// Who sees what (Finance slice 8 plan §6): Finance view reads and nothing more; a member limited
// to projects has no bills at all; one limited to another company can't open them.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test('view-only reads bills and tax details, with nothing to change', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('viewer')
  await page.goto(`/finance/bills?entity=${fixture.entities.victoria.id}&chip=all`)
  await expect(page.getByRole('heading', { level: 1, name: 'Bills' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'New bill' })).toHaveCount(0)
  for (const bill of [fixture.bills.draft, fixture.bills.approved, fixture.bills.cameBack]) {
    await openBill(page, bill.id, bill.number)
    await expect(page.getByRole('region', { name: 'Amounts' })).toBeVisible()
    for (const name of ['Edit', 'Send for approval', 'Send again', 'More actions']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
    await expect(page.getByRole('link', { name: 'Edit tax details' })).toHaveCount(0)
  }
  await checked(page)
  // A link to the form or the sheet does nothing for them.
  await page.goto(`/finance/bills/${fixture.bills.draft.id}?edit=1`)
  await expect(page.getByRole('region', { name: 'Amounts' })).toBeVisible()
  await expect(page).not.toHaveURL(/edit=/)
  await page.goto(`/finance/bills/${fixture.bills.approved.id}?sheet=void`)
  await expect(page.getByRole('region', { name: 'Amounts' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goto('/finance/bills/new')
  await expect(page.getByText('Only finance can record bills.', { exact: false })).toBeVisible()
  await page.goto(`/vendors/${fixture.vendors.ade}?sheet=tax`)
  await expect(page.getByRole('region', { name: 'Tax details' })).toContainText('No tax ID')
  await expect(page.getByRole('button', { name: 'Edit tax details' })).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('a member limited to projects has no bills anywhere', async ({ signIn, fixture }) => {
  const page = await signIn('projectFinance')
  await page.goto('/finance')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText('Collected this month').first()).toBeVisible()
  await expect(page.getByText('You owe')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Bills', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  await page.getByRole('dialog').getByRole('combobox').fill('bill')
  await expect(page.getByRole('option', { name: /New bill|Bills to pay/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.goto('/finance/bills?chip=all')
  await expect(page.getByRole('main')).not.toContainText(fixture.bills.approved.number)
  await page.goto(`/finance/bills/${fixture.bills.approved.id}`)
  await expect(page.getByText('This bill isn’t here.', { exact: false })).toBeVisible()
  await page.goto(`/purchase-orders/${fixture.billingPo.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText(fixture.billingPo.reference)
  const more = page.getByRole('button', { name: 'More actions' })
  if (await more.count()) {
    await more.click()
    await expect(page.getByRole('menuitem', { name: 'Record bill' })).toHaveCount(0)
  }
})

test('finance for another company can’t see or open Victoria Gardens’ bills', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('parkviewFinance')
  await page.goto('/finance/bills?chip=all')
  await expect(page.getByRole('heading', { level: 1, name: 'Bills' })).toBeVisible()
  await expect(page.getByText('No bills yet.', { exact: false })).toBeVisible()
  await page.goto(`/finance/bills/${fixture.bills.approved.id}`)
  await expect(page.getByText('This bill isn’t here.', { exact: false })).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText('BUA')
})
