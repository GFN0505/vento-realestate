import type { Page } from '@playwright/test'
import { expectAccessible } from '../support/allocation-click'
import { confirmOf, expect, openSale, test, toastOf } from '../support/allocations'
import { sheetOf } from '../support/overdue'

// Click-through of J-SAL-06's Sales screens (Sales slice 7 PR 8, owner's rule: every button): the
// sale's ⋯ (Cancel subscription, Mark as defaulted), the end sheet's reasons, Takes effect on,
// Change deduction and Use the terms, Why?, Keep sale with Keep editing and Discard changes, Back,
// a refusal at Why?, a payment landing while it was open (asked again on the new figure), the
// confirm's Keep sale, the blocker's Open receipt, and the waiting state's See the request and
// Cancel request. 1280 and 375 px; axe light and dark on each new surface.

test.setTimeout(240_000)
test.use({ fixtureOption: 'endings', actionTimeout: 15_000 })

const moreOf = (page: Page) => page.getByRole('button', { name: /^More actions for SUB-/ })

async function openEnd(
  page: Page,
  buyer: string,
  item: 'Cancel subscription' | 'Mark as defaulted',
) {
  await openSale(page, buyer)
  await moreOf(page).click()
  await page.getByRole('menuitem', { name: item }).click()
  return sheetOf(page, item)
}

test('the end sheet: Change deduction, Use the terms, reasons, the date, Keep sale and Back', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  const sheet = await openEnd(grace, 'Tunde Bakare', 'Mark as defaulted')
  const refund = sheet.getByRole('region', { name: 'Refund' })
  await expect(refund).toContainText(/Refund due\s*₦36,210,000\.00/)
  // Opened from ⋯, focus lands in the sheet on the picked reason (the menu doesn't take it back).
  await expect(sheet.getByRole('radio', { name: 'Missed payments' })).toBeFocused()

  // Change deduction: starts at the terms' figure; the refund moves as it's typed.
  await sheet.getByRole('button', { name: 'Change deduction' }).click()
  const kept = sheet.getByLabel('Amount to keep')
  await expect(kept).toBeFocused()
  await expect(kept).toHaveValue('6,390,000.00')
  await kept.fill('5000000')
  await expect(refund).toContainText(/Refund due\s*₦37,600,000\.00/)
  await expect(refund).toContainText('Changed · terms: clause 9.2 · 15%, ₦6,390,000.00')
  // What happens follows the changed deduction, never the terms' refund.
  await expect(sheet).toContainText('A refund of ₦37,600,000.00 is recorded for Finance to pay.')
  await expect(sheet).not.toContainText('A refund of ₦36,210,000.00')
  await kept.fill('50000000')
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet.getByText('Enter an amount from ₦0.00 to ₦42,600,000.00')).toBeVisible()
  await expect(sheet.getByText('Say why, in a few words').first()).toBeVisible()
  await expectAccessible(grace)
  await sheet.getByRole('button', { name: 'Use the terms' }).click()
  await expect(refund).toContainText(/Refund due\s*₦36,210,000\.00/)
  await expect(sheet.getByLabel('Amount to keep')).toHaveCount(0)

  // Both reasons, and the date (today is the latest it can take effect).
  await sheet.getByRole('radio', { name: 'Other' }).click()
  await expect(sheet.getByRole('radio', { name: 'Other' })).toBeChecked()
  await sheet.getByRole('radio', { name: 'Missed payments' }).click()
  const date = sheet.getByLabel('Takes effect on')
  await expect(date).toHaveAttribute('max', /^\d{4}-\d{2}-\d{2}$/)

  // Keep sale with something typed asks first; Keep editing keeps it all.
  await sheet.getByLabel('Why?').fill('Unreachable since October.')
  await sheet.getByRole('button', { name: 'Keep sale' }).click()
  const discard = confirmOf(grace, 'Discard your changes?')
  await discard.getByRole('button', { name: 'Keep editing' }).click()
  await expect(sheet.getByLabel('Why?')).toHaveValue('Unreachable since October.')
  await sheet.getByRole('button', { name: 'Keep sale' }).click()
  await discard.getByRole('button', { name: 'Discard changes' }).click()
  await expect(sheet).toBeHidden()
  await expect(grace).not.toHaveURL(/sheet=/)

  // Back closes an untouched sheet.
  await moreOf(grace).click()
  await grace.getByRole('menuitem', { name: 'Mark as defaulted' }).click()
  await expect(sheetOf(grace, 'Mark as defaulted')).toBeVisible()
  // Escape closes an untouched sheet and gives focus back to ⋯.
  await grace.keyboard.press('Escape')
  await expect(sheetOf(grace, 'Mark as defaulted')).toBeHidden()
  await expect(moreOf(grace)).toBeFocused()
  await moreOf(grace).click()
  await grace.getByRole('menuitem', { name: 'Mark as defaulted' }).click()
  await expect(sheetOf(grace, 'Mark as defaulted')).toBeVisible()
  await grace.goBack()
  await expect(sheetOf(grace, 'Mark as defaulted')).toBeHidden()
})

test('a payment landing while the sheet is open is said, and asked again on the new figure', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  const sheet = await openEnd(grace, 'Tunde Bakare', 'Mark as defaulted')
  await sheet.getByLabel('Why?').fill('Unreachable since October.')
  let refused = false
  await grace.route('**/rpc/sales/subscriptions/end', (route) => {
    if (refused) return route.continue()
    refused = true
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        json: {
          defined: false,
          code: 'CONFLICT',
          status: 409,
          message:
            'A payment landed on SUB-0003 while you were here. Check the refund and send for approval.',
          data: { reason: 'money_received' },
        },
      }),
    })
  })
  const quoted = grace.waitForResponse(/\/rpc\/sales\/subscriptions\/endQuote/)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet.getByText(/A payment landed on SUB-\d{4} while you were here/)).toBeVisible()
  // The quote is read again; what was typed stays, and the request goes on the second ask.
  await quoted
  await expect(sheet.getByLabel('Why?')).toHaveValue('Unreachable since October.')
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(grace, /^Sent to .+ for approval/)).toBeVisible()

  // Waiting: See the request, then Cancel request puts ⋯ back.
  const waiting = grace.getByRole('region', { name: 'Approval' })
  await expect(waiting).toContainText('Default waiting for approval by Finance')
  await expectAccessible(grace)
  await waiting.getByRole('link', { name: 'See the request' }).click()
  await expect(grace).toHaveURL(/\/approvals/)
  await grace.goBack()
  await grace
    .getByRole('region', { name: 'Approval' })
    .getByRole('button', { name: 'Cancel request' })
    .click()
  await expect(toastOf(grace, 'Request cancelled')).toBeVisible()
  await expect(grace.getByText('Default waiting for approval by Finance')).toBeHidden()
  await expect(moreOf(grace)).toBeVisible()
})

test('the confirm’s Keep sale leaves the offer as it was; the blocker opens its receipt', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  const sheet = await openEnd(grace, 'Yusuf Bello', 'Cancel subscription')
  await sheet.getByRole('radio', { name: 'Offer withdrawn' }).click()
  await sheet.getByLabel('Why?').fill('Unit withdrawn by the MD.')
  await sheet.getByRole('button', { name: 'Cancel subscription' }).click()
  const confirm = confirmOf(grace, /^Cancel SUB-\d{4}\?$/)
  await expectAccessible(grace)
  await confirm.getByRole('button', { name: 'Keep sale' }).click()
  await expect(confirm).toBeHidden()
  await expect(sheet.getByLabel('Why?')).toHaveValue('Unit withdrawn by the MD.')
  await expect(grace.locator('main header').first()).toContainText('Offered')

  // The owner sees receipts, so Kelechi's blocker links to the held one.
  const owner = await signIn('owner')
  const blocked = await openEnd(owner, 'Kelechi Nwosu', 'Cancel subscription')
  await expect(blocked).toContainText(/is held for AML review on this sale/)
  await blocked.getByRole('link', { name: 'Open receipt' }).click()
  await expect(owner).toHaveURL(/\/finance\/receipts\//)
  await expect(owner.getByRole('heading', { level: 1 })).toContainText('RCT-')
})
