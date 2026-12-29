import type { Page, TestInfo } from '@playwright/test'
import { requestPane } from '../support/approvals'
import {
  type BillsFixture,
  checked,
  expect,
  isPhone,
  openBill,
  openVoid,
  test,
  voidSheet,
} from '../support/bills'

// Every button on an approved bill's void (decision 0082), on desktop and at 375 px: Keep and
// Escape leave the bill alone; a rejection and a cancel from the inbox both leave it approved and
// voidable; a void approved by the owner links its mirror entry and back; a viewer sees it wait
// with nothing to press.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

const WHY = 'Recorded against the wrong PO'

async function ask(page: Page, bill: BillsFixture['bills']['approved']) {
  await openVoid(page, bill.number)
  const sheet = voidSheet(page, bill.number)
  await expect(sheet.getByText(/^Needs approval by /)).toBeVisible()
  await sheet.getByLabel('Reason').fill(WHY)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByRole('region', { name: 'Void' })).toBeVisible()
}

async function openRequest(page: Page, info: TestInfo, number: string) {
  await page.goto('/approvals')
  await page.getByRole('link', { name: new RegExp(`Void bill ${number}`) }).click()
  return isPhone(info) ? page.locator('main') : requestPane(page)
}

test('Keep and Escape leave it; rejected and cancelled, it stays approved; then voided', async ({
  signIn,
  fixture,
}, info) => {
  const bill = fixture.bills.approved
  const officer = await signIn('officer')
  await openBill(officer, bill.id, bill.number)

  await openVoid(officer, bill.number)
  const sheet = voidSheet(officer, bill.number)
  await expect(sheet.getByText(/^Needs approval by /)).toBeVisible()
  await sheet.getByRole('button', { name: 'Keep' }).click()
  await expect(sheet).toBeHidden()
  await openVoid(officer, bill.number)
  await officer.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(officer.getByRole('region', { name: 'Void' })).toHaveCount(0)

  await ask(officer, bill)
  await officer.reload()
  const banner = officer.getByRole('region', { name: 'Void' })
  await expect(banner).toContainText('Void waiting for approval by Finance or Owner')
  // Shown once the request says this is the asker's own, which also sends the link to Mine.
  await expect(banner).toContainText('Whoever asked can’t approve it.')
  await banner.getByRole('link', { name: 'See the request' }).click()
  await expect(officer).toHaveURL(/\/approvals.*tab=mine/)
  await expect(officer.getByRole('button', { name: 'Cancel my request' })).toBeVisible()

  // Aisha rejects it with a comment.
  const aisha = await signIn('finance')
  const rejecting = await openRequest(aisha, info, bill.number)
  await rejecting.getByRole('button', { name: 'Reject', exact: true }).click()
  await expect(aisha.getByText('Enter a comment to reject.')).toBeVisible()
  await aisha.getByRole('textbox', { name: /comment/i }).fill('The PO is right')
  await rejecting.getByRole('button', { name: 'Reject', exact: true }).click()
  await expect(aisha.getByText(/Rejected/).first()).toBeVisible()

  await openBill(officer, bill.id, bill.number)
  await expect(banner).toHaveCount(0)
  // The rejection stays on the bill (rose, with the comment) and in History.
  await expect(
    officer.getByRole('status').filter({ hasText: 'Void rejected by Aisha Bello' }),
  ).toContainText('“The PO is right”')
  await expect(officer.getByRole('region', { name: 'History' })).toContainText(
    'Void rejected by Aisha Bello',
  )
  await checked(officer)

  // Asked again, then cancelled from the inbox.
  await ask(officer, bill)
  await banner.getByRole('link', { name: 'See the request' }).click()
  await officer.getByRole('button', { name: 'Cancel my request' }).click()
  const confirm = officer.getByRole('alertdialog')
  if (await confirm.isVisible()) await confirm.getByRole('button', { name: /^Cancel/ }).click()
  await expect(officer.getByRole('button', { name: 'Cancel my request' })).toHaveCount(0)
  await openBill(officer, bill.id, bill.number)
  await expect(banner).toHaveCount(0)
  await expect(officer.getByRole('button', { name: 'More actions' })).toBeVisible()

  // Asked a third time: a viewer sees it wait with nothing to press.
  await ask(officer, bill)
  const viewer = await signIn('viewer')
  await openBill(viewer, bill.id, bill.number)
  const seen = viewer.getByRole('region', { name: 'Void' })
  await expect(seen).toContainText(`Requested by Chidinma Eze · “${WHY}”`)
  await expect(seen.getByRole('button', { name: 'Cancel request' })).toHaveCount(0)
  await expect(viewer.getByRole('button', { name: 'More actions' })).toHaveCount(0)
  // A viewer can't open Approvals: no link to a page they'd be refused.
  await expect(seen.getByRole('link', { name: 'See the request' })).toHaveCount(0)

  // Aisha may decide it: the bill says so and takes her to the request.
  await openBill(aisha, bill.id, bill.number)
  const hers = aisha.getByRole('region', { name: 'Void' })
  await expect(hers).toContainText('Void waiting for your approval')
  await expect(hers).not.toContainText('Whoever asked can’t approve it.')
  await hers.getByRole('link', { name: 'Review void' }).click()
  await expect(aisha).toHaveURL(/\/approvals/)

  // The owner approves it.
  const owner = await signIn('owner')
  const approving = await openRequest(owner, info, bill.number)
  await approving
    .getByRole('button', { name: /^Void ₦2,107,000(\.00)? bill$/ })
    .first()
    .click()
  await expect(owner.getByText(/voided · JE-\d{4} reverses JE-\d{4}/)).toBeVisible()

  await openBill(officer, bill.id, bill.number)
  await expect(officer.getByText(/Voided .* by .*, asked by Chidinma Eze/)).toBeVisible()
  await checked(officer)

  // The mirror entry opens, and leads back to the bill. Accounting is Aisha's to read.
  await openBill(aisha, bill.id, bill.number)
  const note = await aisha.getByText(/JE-\d{4} reverses its entry/).textContent()
  const mirror = note?.match(/JE-\d{4}/)?.[0] ?? ''
  await aisha
    .getByRole('link', { name: new RegExp(mirror) })
    .first()
    .click()
  await expect(aisha).toHaveURL(/\/accounting\/journals\//)
  await expect(aisha.getByRole('heading', { name: new RegExp(mirror) }).first()).toBeVisible()
  await aisha.getByRole('link', { name: /Open bill/ }).click()
  await expect(aisha).toHaveURL(new RegExp(`/finance/bills/${bill.id}`))
})
