import type { Locator, Page } from '@playwright/test'
import { expect } from './chart'

/*
 * Books settings and opening balances e2e support (Finance slice 3, J-FIN-10), on the chart
 * fixture: nobody has opened Accounting, and Lekki Pearl Estates Ltd has one of Tunde Bakare's
 * receipts last month, so a start at last month's end works out his buyer money.
 */

export { command, expect, test, toastOf } from './chart'

export const BOOKS_PATH = '/finance/accounting/books'

/** The old books' trial balance at the start: 1240, 1420 for a project, the file's own 2200 row
 * (left out: Vento Real Estate works it out) and 3100. Debits and credits differ on purpose. */
export function trialBalanceCsv(project: string): string {
  return [
    'Account code,Account name,Project,Debit,Credit',
    '1240,Prepayments,,"2,000,000.00",',
    `1420,Construction to date,${project},"50,000,000.00",`,
    '2200,Buyer money held,,,"1,000.00"',
    '3100,Retained earnings,,,"10,000,000.00"',
    ',Total,,"52,000,000.00","10,001,000.00"',
  ].join('\n')
}

/** Opens a company's Books settings from the list. */
export async function openBooks(page: Page, company: string) {
  await page.goto(BOOKS_PATH)
  await page.getByRole('link', { name: new RegExp(`^${company}`) }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Books settings' })).toBeVisible()
}

export const sheetOf = (page: Page, name: string | RegExp): Locator =>
  page.getByRole('dialog', { name })

/** A typed line's row (table row on a computer, card on a phone) by its code. */
export function lineOf(page: Page, code: string, phone: boolean): Locator {
  const typed = page.getByRole('region', { name: /^(From your old books|Adjustment lines)/ })
  const row = phone ? typed.getByRole('listitem') : typed.getByRole('row')
  return row.filter({ has: page.getByText(code, { exact: true }) })
}

/** Imports a trial balance from the Opening balances page. */
export async function importTrialBalance(page: Page, csv: string) {
  await page.getByRole('button', { name: 'Import trial balance' }).first().click()
  const sheet = sheetOf(page, 'Import trial balance')
  await sheet.getByLabel(/Choose (another )?file/).setInputFiles({
    name: 'trial-balance.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  })
  // The reader loads on first use: allow a cold dev server its time.
  await expect(sheet.getByText(/trial-balance\.csv/)).toBeVisible({ timeout: 20_000 })
  await sheet.getByRole('button', { name: 'Next' }).click()
  await sheet.getByRole('button', { name: 'Import lines' }).click()
  return sheet
}

/** Adds one typed line through Add line, the sheet left open for the next. */
export async function addLine(
  page: Page,
  line: { account: string; side: 'Debit' | 'Credit'; amount: string },
) {
  const sheet = sheetOf(page, 'Add line')
  await pickAccount(sheet, line.account)
  await sheet.getByText(line.side, { exact: true }).click()
  await sheet.getByLabel('Amount').fill(line.amount)
  await sheet.getByRole('button', { name: 'Add line' }).click()
  await expect(sheet.getByText(new RegExp(`^Added ${line.account.split(' ')[0]} ·`))).toBeVisible()
  return sheet
}

/** Picks an account in the line sheet's Account picker: searched by code, then clicked. */
export async function pickAccount(sheet: Locator, label: string) {
  const picker = sheet.getByRole('combobox', { name: 'Account' })
  await expect(picker).not.toHaveText('Loading accounts…')
  await picker.click()
  // The list is portalled beside the sheet, so it is found on the page.
  const page = sheet.page()
  await page.getByRole('combobox', { name: 'Search accounts' }).fill(label.split(' ')[0] ?? label)
  await page.getByRole('option', { name: label, exact: true }).click()
  await expect(picker).toContainText(label)
}

/** The owner approves the opening balances from the inbox. */
export async function approveOpenings(owner: Page, company: string) {
  await owner.goto('/approvals')
  await owner
    .getByRole('link', { name: /opening balances/i })
    .filter({ hasText: company })
    .first()
    .click()
  // Irreversible: the inbox asks once more, with the amount.
  await owner.getByRole('button', { name: 'Approve opening balances' }).first().click()
  const confirm = owner.getByRole('alertdialog')
  await expect(confirm).toContainText(/^(Start .*'s books|Adjust .*'s opening balances)\?/)
  await expect(confirm).toContainText(/Posts ₦[\d,.]+ of (opening balances|adjustment) dated/)
  await confirm.getByRole('button', { name: /^Approve ₦[\d,.]+$/ }).click()
}
