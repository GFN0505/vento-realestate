import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { makeXlsx } from './make-xlsx'

/*
 * Import BoQ e2e support. A fictional QS file made in the test: a cover sheet, then "Bill of
 * quantities" with a title block (headings on row 4), a bill the import can't place ("Bill No. 1:
 * Odd works", rows 6–9) with a rate typed with a letter O (row 8), then a substructure bill with
 * a lump sum that reads like a running subtotal (row 13, Mark as item) and the bill's subtotal.
 *
 * Once imported into Lekki Pearl: substructure ₦47,490,000, superstructure ₦14,300,000, 7 items,
 * ₦61,790,000.
 */

export const QS_FILE = makeXlsx([
  {
    name: 'Cover',
    rows: [['Fictional Homes Ltd'], ['Lekki Pearl'], ['Bill of quantities, rev 2']],
  },
  {
    name: 'Bill of quantities',
    rows: [
      ['Lekki Pearl · Bill of quantities', null, null, null, null, null, null],
      ['Prepared by a fictional QS', null, null, null, null, null, null],
      [null, null, null, null, null, null, null],
      ['Item', 'Description', 'Unit', 'Qty', 'Rate (₦)', 'Amount (₦)', 'Material'],
      [null, 'Bill No. 1: Odd works', null, null, null, null, null],
      ['1.1', 'Column formwork', 'm²', 600, 9500, 5700000, null],
      ['1.2', 'Beam formwork', 'm²', 400, 9500, 3800000, null],
      ['1.3', 'Starter bars', 'tonne', 2, '1,15O,000', null, null],
      ['1.4', 'Provisional sum, odd works', null, null, null, 2500000, null],
      [null, 'Bill No. 2: Substructure', null, null, null, null, null],
      ['2.1', 'Cement for foundations', 'bag', 1575, 8600, 13545000, 'Cement 42.5R'],
      ['2.2', 'Blinding concrete', 'm³', 120, 85000, 10200000, null],
      [null, 'Dewatering', null, null, null, 23745000, null],
      [null, 'Total carried to collection', null, null, null, 47490000, null],
    ],
  },
])

export const SAMPLE_CSV = readFileSync(
  join(import.meta.dirname, '..', 'fixtures', 'boq-sample.csv'),
)

export async function pickFile(page: Page, name: string, buffer: Buffer, mimeType: string) {
  await page.getByLabel(/Choose (another )?file/).setInputFiles({ name, mimeType, buffer })
}

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** Opens the import page and waits for its heading. */
export async function openImport(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}/import-boq`)
  await expect(page.getByRole('heading', { name: 'Import BoQ', level: 1 })).toBeVisible()
}
