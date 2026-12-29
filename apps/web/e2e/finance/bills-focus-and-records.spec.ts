import { checked, expect, newBill, openBill, openVoid, test, voidSheet } from '../support/bills'

// Focus and records on bills (Finance slice 8), first found as defects testing PR 3 against real
// data and fixed in it: the history names the approver, closing Void bill and Tax details returns
// focus where it started, a voided bill keeps its PO, and an old invoice on 2110 can be billed.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test('the bill’s history names who approved it, not who recorded it', async ({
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

test('Void bill returns focus to ⋯ the first time it closes', async ({ signIn, fixture }) => {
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

test('Keep on Void bill returns focus to ⋯', async ({ signIn, fixture }) => {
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

test('a voided bill still names its purchase order', async ({ signIn, fixture }) => {
  const page = await signIn('officer')
  const bill = fixture.bills.approved
  await openBill(page, bill.id, bill.number)
  const header = page.getByRole('main').locator('header')
  await expect(header).toContainText(fixture.pos.received?.reference ?? '')
  await openVoid(page, bill.number)
  await voidSheet(page, bill.number).getByLabel('Reason').fill('Duplicate')
  await voidSheet(page, bill.number).getByRole('button', { name: 'Send for approval' }).click()
  await expect(page.getByRole('region', { name: 'Void' })).toBeVisible()
  // An approved bill's void is Aisha's to approve (decision 0082).
  const aisha = await signIn('finance')
  await aisha.goto('/approvals')
  await aisha.getByRole('link', { name: new RegExp(`Void bill ${bill.number}`) }).click()
  await aisha
    .getByRole('button', { name: /^Void ₦[\d,.]+ bill$/ })
    .first()
    .click()
  await page.reload()
  await expect(page.getByText(/Voided .* by /).first()).toBeVisible()
  await checked(page)
  await expect(header).toContainText(fixture.pos.received?.reference ?? '')
})

test('an old invoice held on accrued expenses by the opening balances can be billed', async ({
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

test('closing Tax details returns focus to Edit tax details', async ({ signIn, fixture }) => {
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
