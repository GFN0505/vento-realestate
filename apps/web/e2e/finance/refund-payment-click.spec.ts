import { expectNoSidewaysScroll } from '../support/allocation-click'
import { expect, openSale, test, toastOf } from '../support/allocations'
import { sheetOf } from '../support/overdue'

// Click-through of Record refund payment (Sales slice 7 PR 7), the cases the journey spec leaves
// out: a part payment moves the card and Home's queue and leaves the refund open, a date before
// the ending or after today is refused in the sheet, and a double click records one payment.
// 1280 and 375 px.

test.setTimeout(180_000)
test.use({ fixtureOption: 'endings' })

const dayOffset = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

test('a double click on Record records one part payment and the refund stays open', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await openSale(aisha, 'Femi Adebayo')
  const card = aisha.getByRole('region', { name: 'Refund', exact: true })
  await card.getByRole('button', { name: 'Record refund payment' }).click()
  const sheet = sheetOf(aisha, 'Record refund payment')
  await sheet.getByLabel('Amount').fill('1000000')
  await sheet.getByRole('button', { name: 'Record ₦1,000,000.00 refund' }).dblclick()
  await expect(toastOf(aisha, 'Refund of ₦1,000,000.00 recorded')).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(card).toContainText('Refund due ₦23,800,000.00 · ₦11,000,000.00 paid')
  await expect(card).toContainText('₦12,800,000.00 still to pay')
  await expect(
    card.getByRole('list', { name: 'Refund payments' }).getByRole('listitem'),
  ).toHaveCount(2)
  await expectNoSidewaysScroll(aisha)

  await aisha.goto('/')
  const item = aisha.getByRole('list', { name: 'Your queue' }).getByRole('listitem').filter({
    hasText: 'Femi Adebayo',
  })
  await expect(item).toContainText('₦12,800,000.00 left of ₦23,800,000.00')
})

test('a date after today or before the ending is refused and nothing is recorded', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await openSale(aisha, 'Femi Adebayo')
  const card = aisha.getByRole('region', { name: 'Refund', exact: true })
  await card.getByRole('button', { name: 'Record refund payment' }).click()
  const sheet = sheetOf(aisha, 'Record refund payment')
  await sheet.getByLabel('Paid on').fill(dayOffset(2))
  await sheet.getByRole('button', { name: /^Record ₦/ }).click()
  await expect(sheet.getByText('Pick today or an earlier date.')).toBeVisible()
  await sheet.getByLabel('Paid on').fill(dayOffset(-2))
  await sheet.getByRole('button', { name: /^Record ₦/ }).click()
  await expect(sheet.getByText(/^Pick .+ or later: SUB-\d{4} ended then\.$/)).toBeVisible()
  // The date was changed, so Cancel asks before throwing it away.
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await aisha
    .getByRole('alertdialog', { name: 'Discard your changes?' })
    .getByRole('button', { name: 'Discard changes' })
    .click()
  await expect(sheet).toBeHidden()
  await expect(card).toContainText('₦10,000,000.00 paid')
  await expect(
    card.getByRole('list', { name: 'Refund payments' }).getByRole('listitem'),
  ).toHaveCount(1)
})
