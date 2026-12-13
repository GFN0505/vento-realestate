import { expect, test, toastOf } from '../support/receipts'

// J-FIN-04 (payments slice 2): Aisha asks to reverse a receipt. It waits for someone else's
// approval (she can't approve her own); the money counts until then. The owner approves and the
// receipt shows Reversed, struck through in the list.

test.setTimeout(150_000)

test('a reversal waits for approval, then the receipt is reversed', async ({ signIn }) => {
  const aisha = await signIn('finance')
  await aisha.goto('/finance/receipts?q=Tunde')
  await aisha.getByRole('link', { name: 'RCT-0006' }).first().click()
  await expect(aisha.getByRole('heading', { level: 1 })).toContainText('RCT-0006')

  await aisha.getByRole('button', { name: 'More actions for RCT-0006' }).click()
  await aisha.getByRole('menuitem', { name: 'Reverse receipt' }).click()
  const sheet = aisha.getByRole('dialog', { name: 'Reverse RCT-0006?' })
  // Nothing chosen: both are asked for.
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet.getByText('Tell the approver why.')).toBeVisible()
  await sheet.getByLabel('Reason').selectOption('recorded_twice')
  await sheet.getByLabel('Why?').fill('The bank statement shows one transfer, recorded twice.')
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(aisha, /^Sent to .+ for approval/)).toBeVisible()
  await expect(aisha.getByText(/Reversal waiting for approval/).first()).toBeVisible()
  await expect(aisha.getByRole('button', { name: 'More actions for RCT-0006' })).toHaveCount(0)

  const owner = await signIn('owner')
  await owner.goto('/approvals')
  await owner
    .getByRole('link', { name: /RCT-0006/ })
    .first()
    .click()
  await owner
    .getByRole('button', { name: /^(Approve|Reverse)/ })
    .first()
    .click()
  await expect(owner.getByText('Approved', { exact: true }).first()).toBeVisible()

  await aisha.reload()
  await expect(aisha.getByText('Reversed', { exact: true }).first()).toBeVisible()
  await aisha.goto('/finance/receipts?status=reversed')
  await expect(aisha.getByRole('link', { name: 'RCT-0006' }).first()).toBeVisible()
})
