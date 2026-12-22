import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { documentsOf, toastOf } from './allocations'

/* Signed contracts of sale on a subscription (Sales slice 6 PR 6). */

/** A fictional two-page signed contract. */
export const SIGNED_CONTRACT = join(import.meta.dirname, '..', 'fixtures', 'signed-contract.pdf')

export const PHOTO = join(import.meta.dirname, '..', 'fixtures', 'files', 'family-receipt.png')

export const uploadSheetOf = (page: Page) =>
  page.getByRole('dialog', { name: 'Upload signed contract' })

/** The card's Upload signed contract, or Upload new version once there's one. */
export const uploadButtonOf = (page: Page) =>
  documentsOf(page).getByRole('button', { name: /^Upload (signed contract|new version)$/ })

/** Opens the sheet, picks the PDF, waits for it to upload, files it and checks the toast. */
export async function uploadContract(page: Page, version: number, note?: string) {
  await uploadButtonOf(page).click()
  const sheet = uploadSheetOf(page)
  await expect(sheet).toBeVisible()
  await sheet.getByLabel('Choose file').setInputFiles(SIGNED_CONTRACT)
  await expect(sheet.getByText('Uploaded', { exact: true })).toBeVisible()
  if (note) await sheet.getByLabel('Note (optional)').fill(note)
  await sheet.getByRole('button', { name: 'Upload contract' }).click()
  await expect(toastOf(page, `Signed contract uploaded · v${version}`)).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(documentsOf(page).getByText(`Contract of sale v${version}`)).toBeVisible()
}

/** Today in Lagos, as a date field takes it. */
export const lagosToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())
