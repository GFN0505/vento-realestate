import { checked, expect, newBill, openBill, openVoid, test, voidSheet } from '../support/bills'

// Product defects found testing Finance slice 8 PR 3 against real data. Each test states what a
// person should see and fails until the product does it. Move each into its spec once fixed.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test('BUG: the bill’s history names who approved it, not who recorded it', async ({
  signIn,
  fixture,
}) => {
  // BILL-0001 was recorded and sent by Chidinma and approved by Aisha.
  const page = await signIn('officer')
  await openBill(page, fixture.bills.approved.id, fixture.bills.approved.number)
  const history = page.getByRole('region', { name: 'History' })
  await expect(history).toContainText('Approved by Aisha Bello')
  await expect(history).not.toContainText('Approved by Chidinma Eze')
})

test('BUG: Void bill returns focus to ⋯ the first time it closes', async ({ signIn, fixture }) => {
  const page = await signIn('officer')
  const bill = fixture.bills.approved
  await openBill(page, bill.id, bill.number)
  const more = page.getByRole('button', { name: 'More actions' })
  await more.press('Enter')
  await page.getByRole('menuitem', { name: 'Void bill' }).press('Enter')
  await expect(voidSheet(page, bill.number)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(voidSheet(page, bill.number)).toBeHidden()
  await expect(more).toBeFocused()
})

test('BUG: Keep on Void bill returns focus to ⋯', async ({ signIn, fixture }) => {
  const page = await signIn('officer')
  const bill = fixture.bills.approved
  await openBill(page, bill.id, bill.number)
  const more = page.getByRole('button', { name: 'More actions' })
  // Once first, so the sheet's code is already loaded.
  await openVoid(page, bill.number)
  await page.keyboard.press('Escape')
  await expect(voidSheet(page, bill.number)).toBeHidden()
  await openVoid(page, bill.number)
  await voidSheet(page, bill.number).getByRole('button', { name: 'Keep' }).click()
  await expect(voidSheet(page, bill.number)).toBeHidden()
  await expect(more).toBeFocused()
})

test('BUG: a voided bill still names its purchase order', async ({ signIn, fixture }) => {
  const page = await signIn('officer')
  const bill = fixture.bills.approved
  await openBill(page, bill.id, bill.number)
  const header = page.getByRole('main').locator('header')
  await expect(header).toContainText(fixture.pos.received?.reference ?? '')
  await openVoid(page, bill.number)
  await voidSheet(page, bill.number).getByLabel('Reason').fill('Duplicate')
  await voidSheet(page, bill.number)
    .getByRole('button', { name: `Void ${bill.number}` })
    .click()
  await expect(page.getByText(/Voided .* by /).first()).toBeVisible()
  await checked(page)
  await expect(header).toContainText(fixture.pos.received?.reference ?? '')
})

test('BUG: an old invoice held on accrued expenses by the opening balances can be billed', async ({
  signIn,
  fixture,
}) => {
  // Victoria Gardens' opening balances hold ₦3,000,000.00 on 2110, typed the only way the app
  // allows (an opening line has no vendor). Lagos Roofing's old invoice is in it.
  const page = await signIn('officer')
  await newBill(page, fixture.entities.victoria.id, `&vendor=${fixture.vendors.roofing}`)
  await page.getByRole('button', { name: 'Add lines without a PO' }).click()
  await page.getByRole('button', { name: 'Add line' }).click()
  await expect(page.getByRole('menuitem', { name: 'Project cost' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Invoice from the old books' })).toBeVisible()
})

test('BUG: closing Tax details returns focus to Edit tax details', async ({ signIn, fixture }) => {
  const page = await signIn('officer')
  await page.goto(`/vendors/${fixture.vendors.ade}`)
  const edit = page.getByRole('button', { name: 'Edit tax details' })
  const sheet = page.getByRole('dialog', { name: 'Tax details' })
  // Twice: the second time the sheet's code is already loaded.
  for (const _ of [1, 2]) {
    await edit.press('Enter')
    await expect(sheet.getByLabel(/^State/)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    await expect(edit).toBeFocused()
  }
})
