import { expectAccessible, expectNoSidewaysScroll } from '../support/allocation-click'
import { expect, openSale, test, toastOf } from '../support/allocations'
import { sheetOf } from '../support/overdue'

// J-SAL-06 step 3, Finance's side (Sales slice 7 PR 7): Femi Adebayo's sale on Lekki Pearl C-12
// was defaulted with ₦23,800,000.00 to refund, ₦10,000,000.00 of it already paid (seed-endings).
// Aisha sees it in her Home queue, records the rest from the sale (an amount over what is due is
// refused first), and the refund reads paid. The Subscriptions list's *Refund due* chip, the MD's
// *Collected this month*, and Lekki Pearl's refund terms in the letter terms sheet. 1280 and
// 375 px; axe light and dark.

test.setTimeout(180_000)
test.use({ fixtureOption: 'endings' })

test('Aisha pays the rest of Femi Adebayo’s refund from her Home queue', async ({ signIn }) => {
  const aisha = await signIn('finance')
  await aisha.goto('/')
  // Finance's Overdue tile, from payments' ageing (Tunde Bakare).
  const overdue = aisha.getByRole('link', { name: /Overdue/ }).filter({ hasText: '₦12.6m' })
  await expect(overdue).toContainText('1 buyer')
  const queue = aisha.getByRole('list', { name: 'Your queue' })
  const item = queue.getByRole('listitem').filter({ hasText: 'Femi Adebayo' })
  await expect(item).toContainText(/Refund due · SUB-\d{4}/)
  await expect(item).toContainText('₦13,800,000.00 left of ₦23,800,000.00 · Femi Adebayo')
  await expect(item).toContainText(/Ended \d{1,2} \w{3}/)
  await expectNoSidewaysScroll(aisha)
  await expectAccessible(aisha)

  await item.getByRole('link', { name: /^Record refund payment/ }).click()
  await expect(aisha).toHaveURL(/sheet=record-refund/)
  const sheet = sheetOf(aisha, 'Record refund payment')
  await expect(sheet).toContainText('Femi Adebayo · SUB-')
  await expect(sheet).toContainText('₦13,800,000.00 still due of ₦23,800,000.00')
  await expect(sheet.getByLabel('Amount')).toHaveValue('13,800,000.00')
  await expectAccessible(aisha)

  // More than is still due is refused before anything is sent.
  await sheet.getByLabel('Amount').fill('13800000.01')
  await sheet.getByRole('button', { name: 'Record refund', exact: true }).click()
  await expect(sheet.getByText('Only ₦13,800,000.00 is still due.')).toBeVisible()
  await sheet.getByLabel('Amount').fill('13800000')
  await sheet.getByLabel('Reference (optional)').fill('TRF-0102')
  await sheet.getByRole('button', { name: 'Add a note' }).click()
  await sheet.getByLabel('Note (optional)').fill('Balance of the refund.')
  await sheet.getByRole('button', { name: 'Record ₦13,800,000.00 refund' }).click()
  await expect(toastOf(aisha, 'Refund of ₦13,800,000.00 recorded')).toBeVisible()
  await expect(sheet).toBeHidden()

  const card = aisha.getByRole('region', { name: 'Refund', exact: true })
  await expect(card).toContainText('Refund paid ₦23,800,000.00')
  await expect(card).toContainText('Received ₦28,000,000.00 · clause 9.2 · 15% kept ₦4,200,000.00')
  await expect(card.getByRole('list', { name: 'Refund payments' })).toContainText('Ref TRF-0102')
  await expect(card.getByRole('button', { name: 'Record refund payment' })).toHaveCount(0)
  await expectNoSidewaysScroll(aisha)

  await aisha.goto('/')
  await expect(aisha.getByText('No refunds to pay. You’re clear for today.')).toBeVisible()
})

test('Cancel closes Record refund payment without recording; the chip lists refunds due', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await aisha.goto('/sales/subscriptions')
  const filtered = aisha.waitForResponse(/\/rpc\/sales\/subscriptions\/list/)
  // The chip carries its count for Finance view, so owners find refunds without the Home queue.
  await aisha.getByRole('button', { name: 'Refund due · 1' }).click()
  await filtered
  await expect(aisha).toHaveURL(/status=refund_due/)
  await expect(aisha.getByRole('link', { name: /Femi Adebayo/ }).first()).toBeVisible()
  await expect(aisha.getByText('Tunde Bakare')).toHaveCount(0)
  await aisha
    .getByRole('link', { name: /Femi Adebayo/ })
    .first()
    .click()
  const card = aisha.getByRole('region', { name: 'Refund', exact: true })
  await expect(card).toContainText('Refund due ₦23,800,000.00 · ₦10,000,000.00 paid')
  await card.getByRole('button', { name: 'Record refund payment' }).click()
  const sheet = sheetOf(aisha, 'Record refund payment')
  await expect(sheet.getByLabel('From account')).toBeVisible()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  await expect(card).toContainText('Part paid')
})

test('Grace reads the refund but can’t record it, and has no Refund due chip', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto('/sales/subscriptions')
  await expect(grace.getByRole('button', { name: 'Ready to allocate' })).toBeVisible()
  await expect(grace.getByRole('button', { name: 'Refund due' })).toHaveCount(0)
  await openSale(grace, 'Femi Adebayo')
  const card = grace.getByRole('region', { name: 'Refund', exact: true })
  await expect(card).toContainText('Refund due ₦23,800,000.00 · ₦10,000,000.00 paid')
  await expect(card.getByRole('button', { name: 'Record refund payment' })).toHaveCount(0)
})

test('the MD sees Collected this month on Home, and it opens Receipts', async ({ signIn }) => {
  const owner = await signIn('owner')
  await owner.goto('/')
  const tile = owner.getByRole('link', { name: /Collected this month/ })
  await expect(tile).toContainText(/₦[\d.]+(m|bn|k)?/)
  await expect(tile).toContainText(/of what fell due|No receipts yet|Nothing fell due this month/)
  await tile.click()
  await expect(owner).toHaveURL(/\/finance\/receipts/)
})

test('the owner keeps Lekki Pearl’s refund terms in the letter terms sheet', async ({ signIn }) => {
  const owner = await signIn('owner')
  await openSale(owner, 'Femi Adebayo')
  const url = new URL(owner.url())
  url.searchParams.set('sheet', 'letter-terms')
  await owner.goto(url.toString())
  const sheet = sheetOf(owner, 'Letter terms')
  await expect(sheet.getByLabel('On cancellation, keep')).toHaveValue('10')
  await expect(sheet.getByLabel('On default, keep')).toHaveValue('15')
  await expect(sheet.getByLabel('Clause (optional)').nth(1)).toHaveValue('9.2')
  await expectAccessible(owner)
  await sheet.getByLabel('On default, keep').fill('100.5')
  await sheet.getByRole('button', { name: 'Save terms' }).click()
  await expect(sheet.getByText('Enter a percent from 0 to 100')).toBeVisible()
  await sheet.getByLabel('On default, keep').fill('20')
  await sheet.getByRole('button', { name: 'Save terms' }).click()
  await expect(toastOf(owner, 'Letter terms saved')).toBeVisible()
  await owner.goto(url.toString())
  await expect(sheetOf(owner, 'Letter terms').getByLabel('On default, keep')).toHaveValue('20')
})
