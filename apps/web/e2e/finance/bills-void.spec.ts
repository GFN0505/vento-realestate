import { checked, expect, openBill, openVoid, test, toastOf, voidSheet } from '../support/bills'

// Voiding an approved bill is maker-checker (decision 0082; J-FIN-06, docs/journeys/05-finance.md
// "Void"), on desktop and at 375 px: Chidinma asks to void BILL-0001 with a reason, can't approve
// her own request, and Aisha approves it from the Approvals inbox. The bill is then void, by
// Aisha and asked by Chidinma, and its entry is reversed. Asking and cancelling: bills-page.spec.ts.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const WHY = 'Recorded against the wrong PO'

test('an approved bill’s void is asked for by Chidinma and approved by Aisha', async ({
  signIn,
  fixture,
}) => {
  const bill = fixture.bills.approved

  // Chidinma asks: the sheet says it goes for approval, and who approves it.
  const chidinma = await signIn('officer')
  await openBill(chidinma, bill.id, bill.number)
  await openVoid(chidinma, bill.number)
  const sheet = voidSheet(chidinma, bill.number)
  await expect(sheet.getByText(/^Needs approval by /)).toBeVisible()
  await sheet.getByLabel('Reason').fill(WHY)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(chidinma, /for approval/)).toBeVisible()
  const banner = chidinma.getByRole('region', { name: 'Void' })
  await expect(banner).toContainText(`Requested by Chidinma Eze · “${WHY}”`)
  await checked(chidinma)

  // Her own request: she can't approve it.
  await banner.getByRole('link', { name: 'See the request' }).click()
  await expect(chidinma.getByText('This is your own request.')).toBeVisible()
  await expect(chidinma.getByRole('button', { name: /^Void ₦/ })).toHaveCount(0)
  await checked(chidinma)

  // Aisha approves it from the inbox: the bill, vendor, amount and reason are on it.
  const aisha = await signIn('finance')
  await aisha.goto('/approvals')
  await aisha
    .getByRole('link', { name: new RegExp(`Void bill ${bill.number} · BUA Distributors Ltd`) })
    .click()
  await expect(aisha.getByText(WHY).first()).toBeVisible()
  await expect(aisha.getByText('₦2,107,000.00').first()).toBeVisible()
  await expect(aisha.getByText(/reversed on the day it's approved/).first()).toBeVisible()
  await checked(aisha)
  await aisha
    .getByRole('button', { name: /^Void ₦2,107,000(\.00)? bill$/ })
    .first()
    .click()
  await expect(
    toastOf(aisha, new RegExp(`${bill.number} voided · JE-\\d{4} reverses JE-\\d{4}`)),
  ).toBeVisible()

  // The bill is void: by Aisha, asked by Chidinma, its entry reversed.
  await openBill(aisha, bill.id, bill.number)
  await expect(aisha.getByText(/Voided .* by Aisha Bello, asked by Chidinma Eze/)).toBeVisible()
  await expect(aisha.getByText(`“${WHY}”`).first()).toBeVisible()
  await expect(aisha.getByText(/JE-\d{4} reverses its entry/)).toBeVisible()
  await expect(aisha.getByRole('button', { name: 'More actions' })).toHaveCount(0)
  await checked(aisha)
})
