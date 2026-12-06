import type { Page } from '@playwright/test'
import {
  decideOnPo,
  expect,
  openPo,
  openPurchases,
  test,
  VICTORIA,
  visible,
} from '../support/procurement'

// Approval on purchase orders (slice 4 PR 5): the organization's rules (over ₦5m Finance; over
// ₦20m Finance, then Owner) read at the total with VAT, a rejection with its comment and Send
// again, nobody approving their own draft, and Cancel request. Dates come from the fixture.

test.setTimeout(180_000)

/** A new PO for BUA with one typed line of `bags` at ₦9,800, left unsaved. */
async function fillPo(page: Page, projectId: string, bags: string) {
  await page.goto(`/purchase-orders/new?project=${projectId}`)
  await page.getByPlaceholder('Search vendors').fill('BUA')
  await page.getByRole('button', { name: /^BUA Distributors Ltd/ }).click()
  await page.getByRole('textbox', { name: 'Item' }).fill('Cement 42.5R')
  await page.getByRole('textbox', { name: 'Quantity' }).fill(bags)
  await page.getByRole('textbox', { name: 'Unit' }).fill('bag')
  await page.getByRole('textbox', { name: 'Rate' }).fill('9800')
}

const projectOf = (fixture: { projects: Record<string, string> }) => {
  const id = fixture.projects[VICTORIA]
  if (!id) throw new Error('no project')
  return id
}

test('a PO of about ₦4m is issued at once, with no Send for approval', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  // 400 bags × ₦9,800 = ₦3,920,000 + VAT ₦294,000 = ₦4,214,000.
  await fillPo(kunle, projectOf(fixture), '400')
  await expect(
    kunle.getByText('No approval needed at this amount: it’s issued at once.'),
  ).toBeVisible()
  await visible(kunle, 'Issue PO').click()
  await expect(kunle.getByText('Approved · awaiting delivery')).toBeVisible()
  await expect(kunle.getByText('₦4,214,000').first()).toBeVisible()
})

test('a PO of about ₦6m asks Finance, and one of ₦21m asks Finance then the Owner', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  // 560 bags = ₦5,488,000 + VAT ₦411,600 = ₦5,899,600: over ₦5m, under ₦20m.
  await fillPo(kunle, projectOf(fixture), '560')
  await expect(kunle.getByText('Needs approval by Finance.')).toBeVisible()
  // 2,000 bags = ₦19,600,000 + VAT ₦1,470,000 = ₦21,070,000: over ₦20m only with the VAT.
  await kunle.getByRole('textbox', { name: 'Quantity' }).fill('2000')
  await expect(kunle.getByText(/Needs approval by Finance, then Owner/)).toBeVisible()
})

test('a PO whose VAT takes it over ₦5m is shown as needing approval before it is saved', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  // 490 bags = ₦4,802,000 before VAT (under ₦5m) and ₦5,162,150 with it (over).
  await fillPo(kunle, projectOf(fixture), '490')
  await expect(kunle.getByText('Needs approval by Finance.')).toBeVisible()
  await expect(visible(kunle, 'Send for approval')).toBeVisible()
})

test('a rejection shows who and why on the draft, and Edit then Send again waits for approval once more', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await openPo(kunle, fixture.pos.rejected)
  await expect(kunle.getByText(/^Rejected by Aisha Bello on /)).toBeVisible()
  await expect(
    kunle.getByRole('status').getByText('“Ask Lekki Building Supplies for a price first”'),
  ).toBeVisible()
  await visible(kunle, 'Edit').click()
  await expect(kunle).toHaveURL(/edit=(1|true)/)
  await kunle.getByRole('textbox', { name: 'Quantity' }).fill('620')
  await visible(kunle, 'Save draft').click()
  await expect(kunle.getByRole('heading', { name: fixture.pos.rejected.reference })).toBeVisible()
  await visible(kunle, 'Send for approval').click()
  const sheet = kunle.getByRole('dialog', { name: 'Send for approval' })
  await sheet.getByLabel('Why?').fill('Lekki has no stock of this grade')
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(kunle.getByText('Waiting for approval by Aisha Bello').first()).toBeVisible()
})

test('Aisha rejects a PO with a comment, and the comment is on the draft', async ({
  fixture,
  signIn,
}) => {
  const aisha = await signIn('finance')
  await decideOnPo(aisha, fixture.pos.waiting, 'reject', 'Get a second quote')
  const kunle = await signIn('pm')
  await openPo(kunle, fixture.pos.waiting)
  await expect(kunle.getByRole('status').getByText('“Get a second quote”')).toBeVisible()
  await expect(kunle.getByText('Waiting for approval by')).toHaveCount(0)
})

test('the drafter cannot approve their own PO, and the inbox has no approve button for them', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await openPo(kunle, fixture.pos.waiting)
  await expect(kunle.getByText(/can't approve it/)).toBeVisible()
  await kunle.getByRole('link', { name: 'See the request' }).click()
  await expect(kunle.getByRole('button', { name: /^Approve .*PO$/ })).toHaveCount(0)
})

test('Cancel request withdraws a waiting PO back to a draft', async ({ fixture, signIn }) => {
  const kunle = await signIn('pm')
  await openPo(kunle, fixture.pos.waiting)
  await kunle.getByRole('button', { name: 'Cancel request' }).click()
  await expect(kunle.getByText('Waiting for approval by')).toHaveCount(0)
  // Nobody sent it back: the sender withdrew it, so it simply goes for approval again.
  await expect(visible(kunle, 'Send for approval')).toBeVisible()
})

test('someone other than the sender is not offered Cancel request on a waiting PO', async ({
  fixture,
  signIn,
}) => {
  const halima = await signIn('engineer')
  await openPo(halima, fixture.pos.waiting)
  await expect(halima.getByRole('button', { name: 'Cancel request' })).toHaveCount(0)
})

test('a material request is cancelled with a reason by its requester, and shows cancelled', async ({
  fixture,
  signIn,
}) => {
  const halima = await signIn('engineer')
  await openPurchases(halima, fixture, `&request=${fixture.request.id}`)
  const sheet = halima.getByRole('dialog', { name: 'Material request' })
  await sheet.getByRole('button', { name: 'Cancel request' }).click()
  const dialog = halima.getByRole('alertdialog')
  await dialog.getByRole('button', { name: 'Cancel request' }).click()
  await expect(dialog.getByText('Say why, e.g. ordered by phone already')).toBeVisible()
  await dialog.getByLabel('Reason').fill('Ordered by phone already')
  await dialog.getByRole('button', { name: 'Cancel request' }).click()
  await expect(halima.getByText(`${fixture.request.reference} cancelled`)).toBeVisible()
})
