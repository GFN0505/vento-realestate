import type { Page } from '@playwright/test'
import { expectAccessible, expectNoSidewaysScroll } from '../support/allocation-click'
import { confirmOf, documentsOf, expect, openSale, test, toastOf } from '../support/allocations'
import { sheetOf } from '../support/overdue'

// J-SAL-06 (Sales slice 7 plan §8): Grace cancels Yusuf Bello's offer at once, after a confirm,
// and B-07 is available again. She marks Tunde Bakare defaulted: the sheet shows the refund from
// Lekki Pearl's terms (clause 9.2, 15% kept) and sends it for approval; Aisha (Finance) then
// Olumide (Owner) approve, and the sale reads Defaulted, C-09 is available and the letters are
// void. Kelechi's held cash blocks ending; Adaeze, who isn't overdue, can't be marked defaulted.
// (Recording the refund payment is refund-payment.spec.ts.) 1280 and 375 px; axe light and dark.

test.setTimeout(240_000)
test.use({ fixtureOption: 'endings' })

const moreOf = (page: Page) => page.getByRole('button', { name: /^More actions for SUB-/ })

async function approveAs(page: Page, label: 'Approve default' | 'Approve cancellation') {
  await page.goto('/approvals')
  await page
    .getByRole('link', { name: /Tunde Bakare/ })
    .first()
    .click()
  await page.getByRole('button', { name: label }).click()
  const confirm = confirmOf(page, `${label}?`)
  await expect(confirm).toContainText('Tunde Bakare · ₦42,600,000')
  await expect(confirm).toContainText("This can't be undone once it's approved.")
  await confirm.getByRole('button', { name: label }).click()
  await expect(confirm).toBeHidden()
}

test('Grace cancels Yusuf Bello’s offer at once, after the confirm', async ({ signIn }) => {
  const grace = await signIn('sales')
  await openSale(grace, 'Yusuf Bello')
  await moreOf(grace).click()
  // An offer can only be cancelled.
  await expect(grace.getByRole('menuitem', { name: /Mark as defaulted/ })).toHaveCount(0)
  await grace.getByRole('menuitem', { name: 'Cancel subscription' }).click()
  await expect(grace).toHaveURL(/sheet=cancel/)
  const sheet = sheetOf(grace, 'Cancel subscription')
  await expect(sheet).toContainText('Yusuf Bello · Victoria Gardens Phase 2 B-07')
  await expect(sheet).toContainText('Nothing has been received, so this takes effect at once.')
  await expect(sheet.getByRole('region', { name: 'Refund' })).toHaveCount(0)
  await expect(sheet.getByRole('region', { name: 'What happens' })).toContainText(
    'B-07 becomes available',
  )
  await expectAccessible(grace)
  await expectNoSidewaysScroll(grace)

  await sheet.getByRole('radio', { name: 'Buyer asked to cancel' }).click()
  await sheet.getByLabel('Why?').fill('Yusuf is relocating and asked to cancel.')
  await sheet.getByRole('button', { name: 'Cancel subscription' }).click()
  const confirm = confirmOf(grace, /^Cancel SUB-\d{4}\?$/)
  await expect(confirm).toContainText('B-07 becomes available')
  await expect(confirm).toContainText("This can't be undone.")
  await confirm.getByRole('button', { name: 'Cancel subscription' }).click()
  await expect(toastOf(grace, /^SUB-\d{4} cancelled\. B-07 is available again\.$/)).toBeVisible()
  await expect(sheet).toBeHidden()

  const header = grace.locator('main header').first()
  await expect(header).toContainText(/Cancelled \d{1,2} \w{3} \d{4}/)
  const ended = grace.getByRole('region', { name: 'Sale ended' })
  await expect(ended).toContainText(/Cancelled \d{1,2} \w{3} \d{4} · Buyer asked to cancel/)
  await expect(ended).toContainText('Ended by Grace Umeh')
  await expect(header).toContainText(/Offered .+ – .+ \d{4}/)
  await expect(moreOf(grace)).toHaveCount(0)
  await expectAccessible(grace)

  // B-07 is on sale again.
  await header.getByRole('link', { name: 'Unit B-07' }).click()
  await expect(grace.getByRole('heading', { level: 1 })).toContainText('B-07')
  await expect(grace.getByText('Available', { exact: true }).first()).toBeVisible()
})

test('Tunde Bakare is defaulted with a refund, on Finance’s and the Owner’s approval', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  await openSale(grace, 'Tunde Bakare')
  await moreOf(grace).click()
  await grace.getByRole('menuitem', { name: 'Mark as defaulted' }).click()
  await expect(grace).toHaveURL(/sheet=default/)
  const sheet = sheetOf(grace, 'Mark as defaulted')
  await expect(sheet).toContainText('Tunde Bakare · Lekki Pearl C-09')
  await expect(sheet.getByRole('radio', { name: 'Missed payments' })).toBeChecked()
  const refund = sheet.getByRole('region', { name: 'Refund' })
  await expect(refund).toContainText('₦42,600,000.00')
  await expect(refund).toContainText('Clause 9.2 · 15% kept')
  await expect(refund).toContainText('− ₦6,390,000.00')
  await expect(refund).toContainText(/Refund due\s*₦36,210,000\.00/)
  await expect(sheet).toContainText('Finance, then Owner')
  await expectAccessible(grace)
  await expectNoSidewaysScroll(grace)

  await sheet.getByLabel('Why?').fill('Unreachable since October; three instalments unpaid.')
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(grace, /^Sent to .+ for approval/)).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(grace.getByText('Default waiting for approval by Finance')).toBeVisible()
  await expect(moreOf(grace)).toHaveCount(0)

  // Grace can't approve her own request; Aisha (Finance) then Olumide (Owner) do.
  const aisha = await signIn('finance')
  await approveAs(aisha, 'Approve default')
  const owner = await signIn('owner')
  await approveAs(owner, 'Approve default')

  await grace.reload()
  const header = grace.locator('main header').first()
  await expect(header).toContainText(/Defaulted \d{1,2} \w{3} \d{4}/)
  const ended = grace.getByRole('region', { name: 'Sale ended' })
  await expect(ended).toContainText(/Defaulted \d{1,2} \w{3} \d{4} · Missed payments/)
  await expect(ended).toContainText('Ended by Grace Umeh, approved by Aisha Bello, Olumide Bankole')
  await expect(header).toContainText(/Active .+ – .+ \d{4}/)
  await expect(grace.getByRole('region', { name: 'Refund', exact: true })).toContainText(
    /Refund due\s*₦36,210,000\.00/,
  )
  await expect(documentsOf(grace)).toContainText('Void')
  await expectAccessible(grace)
  await header.getByRole('link', { name: 'Unit C-09' }).click()
  await expect(grace.getByText('Available', { exact: true }).first()).toBeVisible()
})

test('Kelechi’s held cash blocks ending, and Adaeze can’t be marked defaulted', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  const grace = await signIn('sales')
  await openSale(grace, 'Adaeze Okonkwo')
  await moreOf(grace).click()
  const defaulted = grace.getByRole('menuitem', { name: /Mark as defaulted/ })
  await expect(defaulted).toHaveAttribute('aria-disabled', 'true')
  await expect(defaulted).toContainText('Only overdue subscriptions can be marked as defaulted.')
  await grace.keyboard.press('Escape')

  await openSale(aisha, 'Kelechi Nwosu')
  // Finance doesn't end sales: no ⋯ for Aisha.
  await expect(moreOf(aisha)).toHaveCount(0)
  await openSale(grace, 'Kelechi Nwosu')
  await moreOf(grace).click()
  await grace.getByRole('menuitem', { name: 'Cancel subscription' }).click()
  const sheet = sheetOf(grace, 'Cancel subscription')
  await expect(sheet).toContainText(/is held for AML review on this sale/)
  await expect(sheet).toContainText('Clear it or reverse it before ending the sale.')
  await expect(sheet.getByRole('button', { name: 'Send for approval' })).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'Cancel subscription' })).toHaveCount(0)
  // The form stays for reference only; Keep sale is the one way on.
  await expect(sheet.getByRole('radio', { name: 'Buyer asked to cancel' })).toBeDisabled()
  await expectAccessible(grace)
  await sheet.getByRole('button', { name: 'Keep sale' }).click()
  await expect(sheet).toBeHidden()

  // An ended sale's ?sheet=cancel can't open, so it leaves the address.
  await openSale(grace, 'Femi Adebayo')
  const url = new URL(grace.url())
  url.searchParams.set('sheet', 'cancel')
  await grace.goto(url.toString())
  await expect(grace.getByRole('region', { name: 'Sale ended' })).toBeVisible()
  await expect(grace).not.toHaveURL(/sheet=/)
})
