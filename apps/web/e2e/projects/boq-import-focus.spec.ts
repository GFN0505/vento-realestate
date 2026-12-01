import type { Page } from '@playwright/test'
import { MATERIAL_AREA_CSV, MONEY_TEXT_FILE, ODD_BILLS_FILE } from '../support/boq-files'
import { itemRows, stageJob } from '../support/boq-import-api'
import { button, countsLine, toPreview } from '../support/boq-import-flow'
import { expect, PROJECT_NAMES, projectOf, test } from '../support/projects'

// UI review 1: after an inline fix on Preview & fix, focus never falls on the page body. It stays
// in the field being edited, moves to the control that replaced the one pressed, or to the next
// row that needs a fix; after Undo import it lands on the "Import undone" heading.

const LEKKI = PROJECT_NAMES.lekki

/** The focused element's tag and accessible label, for messages when it goes astray. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement
    return el && el !== document.body
      ? `${el.tagName}:${el.getAttribute('aria-label') ?? el.textContent?.trim() ?? ''}`
      : 'BODY'
  })

test('a rate typed then Tab keeps focus in the row while it re-evaluates', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'money.xlsx', MONEY_TEXT_FILE)
  await page.getByLabel('Rate, row 5').fill('500')
  await page.keyboard.press('Tab')
  await expect(countsLine(page)).toContainText('4 ready · 1 need fixing')
  await expect.poll(() => focused(page)).not.toBe('BODY')
  // The fixed row keeps its inputs, with the value cleaned up.
  await expect(page.getByLabel('Rate, row 5')).toHaveValue('500')
})

test('Enter keeps focus in the field, and the field shows the cleaned value', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'money.xlsx', MONEY_TEXT_FILE)
  const rate = page.getByLabel('Rate, row 7')
  await rate.fill('1234.50')
  await rate.press('Enter')
  await expect(countsLine(page)).toContainText('4 ready · 1 need fixing')
  await expect(rate).toBeFocused()
  await page.getByLabel('Rate, row 5').focus()
  await expect(rate).toHaveValue('1,234.50')
})

test('Skip row moves focus to Include row, and Include row back to Skip row', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'money.xlsx', MONEY_TEXT_FILE)
  await page.getByRole('button', { name: 'Skip row, row 5' }).click()
  await expect(page.getByRole('button', { name: 'Include row, row 5' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Skip row, row 5' })).toBeFocused()
})

test('Leave blank moves focus on, never to the page body', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'materials.csv', MATERIAL_AREA_CSV)
  await page.getByRole('button', { name: 'Leave blank, row 4' }).click()
  await expect(countsLine(page)).toContainText('need fixing')
  await expect.poll(() => focused(page)).not.toBe('BODY')
})

test('setting a phase for a whole bill moves focus to the next row that needs one', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'odd.xlsx', ODD_BILLS_FILE)
  await page.getByLabel('Phase for row 3').selectOption({ label: 'Finishing' })
  await page
    .getByRole('button', { name: 'Set Finishing for every row in “Bill No. 9: Odd works”' })
    .click()
  await expect(countsLine(page)).toContainText('3 ready · 1 need fixing')
  await expect(page.getByLabel('Phase for row 7')).toBeFocused()
})

test('after Undo import, focus is on the "Import undone" heading', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  const id = projectOf(fixture, LEKKI)
  await page.goto(`/projects/${id}`)
  const jobId = await stageJob(page, id, 'undo-focus.csv', itemRows(2))
  await page.goto(`/projects/${id}/import-boq?step=import&job=${jobId}`)
  await button(page, 'Import 2 items').click()
  await page.getByRole('button', { name: 'Undo import' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Undo this import?' })
  // The words stay as they were while the dialog closes (no "Remove 0 items").
  await expect(confirm.getByRole('button', { name: 'Remove 2 items' })).toBeVisible()
  await confirm.getByRole('button', { name: 'Remove 2 items' }).click()
  await expect(page.getByRole('heading', { name: 'Import undone' })).toBeFocused()
})
