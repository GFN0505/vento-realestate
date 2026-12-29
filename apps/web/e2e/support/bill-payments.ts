import type { Locator, Page } from '@playwright/test'
import { expect, openBill } from './bills'

/* Bill payments' e2e support (Finance slice 9), on the `bills` fixture: two NGN accounts. */

/** "430000.00" → "₦430,000.00". */
export const naira = (v: string | number) =>
  `₦${Number(v).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`

export const paySheet = (page: Page) => page.getByRole('dialog', { name: /^Pay / })
export const settleBox = (s: Locator) => s.getByLabel('Amount of the bill to settle')
export const payButton = (s: Locator) => s.locator('[data-pay-submit]')
export const recordPayment = (page: Page) =>
  page.getByRole('button', { name: 'Record payment', exact: true })

export async function openPay(page: Page) {
  await recordPayment(page).click()
  const sheet = paySheet(page)
  await expect(settleBox(sheet)).toBeVisible()
  return sheet
}

/** Picks the account ending in `last4` in From account. */
export async function fromAccount(sheet: Locator, last4 = '6789') {
  const select = sheet.getByLabel('From account')
  const value = await select.locator('option', { hasText: last4 }).getAttribute('value')
  await select.selectOption(value ?? '')
}

/** Records a payment of `amount` (all that's left when omitted) from Wema, through the sheet. */
export async function payFromPage(page: Page, amount?: string) {
  const sheet = await openPay(page)
  if (amount) await settleBox(sheet).fill(amount)
  await fromAccount(sheet)
  await expect(payButton(sheet)).toBeEnabled()
  await payButton(sheet).click()
  await expect(sheet).toBeHidden()
}

export async function payBill(page: Page, bill: { id: string; number: string }, amount?: string) {
  await openBill(page, bill.id, bill.number)
  await payFromPage(page, amount)
}

export const payments = (page: Page) => page.getByRole('region', { name: 'Payments' })
export const paymentRows = (page: Page) => payments(page).locator(':scope > ul > li')
export const reverseSheet = (page: Page) =>
  page.getByRole('dialog', { name: /^Reverse the .* payment\?$/ })

/** ⋯ → Reverse payment on the payment whose row holds `text`. */
export async function openReverse(page: Page, text: string) {
  await paymentRows(page)
    .filter({ hasText: text })
    .getByRole('button', { name: /^More actions for the/ })
    .click()
  await page.getByRole('menuitem', { name: 'Reverse payment' }).click()
  await expect(reverseSheet(page)).toBeVisible()
  return reverseSheet(page)
}

export async function askReversal(page: Page, text: string, reason: string) {
  const sheet = await openReverse(page, text)
  await sheet.getByLabel('Reason').fill(reason)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet).toBeHidden()
}

export const tile = (page: Page, name: 'You owe' | 'Spent this month') =>
  page.getByRole('group', { name })
