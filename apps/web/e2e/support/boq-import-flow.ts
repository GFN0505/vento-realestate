import { expect, type Locator, type Page } from '@playwright/test'
import { openImport, pickFile, XLSX_TYPE } from './boq-import'

/*
 * Steps every Import BoQ spec repeats: walk to Preview & fix with a file, and find a button, the
 * counts line or one row on a phone (cards) and on a desktop (table) alike.
 */

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** "3 ready · 2 need fixing · 1 heading": the counts line under Preview & fix. */
export const countsLine = (page: Page) =>
  page
    .getByRole('status')
    .filter({ hasText: /\d+ ready/ })
    .first()

/** The row (a table row on desktop, a card on a phone) that shows this text. */
export const previewRow = (page: Page, text: string | RegExp): Locator =>
  page.getByRole('row').or(page.getByRole('listitem')).filter({ hasText: text }).first()

export async function chooseFile(page: Page, name: string, buffer: Buffer) {
  const csv = name.endsWith('.csv')
  await pickFile(page, name, buffer, csv ? 'text/csv' : XLSX_TYPE)
}

/** Upload → Map columns → Check rows, stopping on Preview & fix with the job in the address. */
export async function toPreview(page: Page, projectId: string, name: string, buffer: Buffer) {
  await openImport(page, projectId)
  await chooseFile(page, name, buffer)
  await button(page, 'Next').click()
  await button(page, 'Check rows').click()
  await expect(page).toHaveURL(/step=preview&job=/)
  await expect(countsLine(page)).toBeVisible()
}

/** The staged job's id, from the address. */
export function jobIdOf(page: Page): string {
  const id = new URL(page.url()).searchParams.get('job')
  if (!id) throw new Error('The address has no job')
  return id
}
