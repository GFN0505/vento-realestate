import {
  COVER_AND_GAPS_FILE,
  LONG_AND_HIDDEN_FILE,
  LUMP_SUMS_FILE,
  MATERIAL_AREA_CSV,
  MONEY_TEXT_FILE,
  ODD_BILLS_FILE,
  PHASE_WORDS_FILE,
} from '../support/boq-files'
import { openImport } from '../support/boq-import'
import { button, chooseFile, countsLine, previewRow, toPreview } from '../support/boq-import-flow'
import { expect, PROJECT_NAMES, projectOf, test } from '../support/projects'

// Import BoQ with the files a QS really sends (decision 0033: the server reads every cell as
// text). Fictional data throughout; each file is walked in the page, not only through the API.

const LEKKI = PROJECT_NAMES.lekki

test('reads money typed as text, and says what it could not read', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'money.xlsx', MONEY_TEXT_FILE)
  // ₦1,500.00, N2,000 and a dash for nil are read; a bracketed rate and "1.234,56" are not.
  await expect(countsLine(page)).toHaveText('3 ready · 2 need fixing · 1 heading')
  await expect(page.getByText('Enter a rate of 0 or more.')).toBeVisible()
  await expect(
    page.getByText('Can\'t tell where the point is in "1.234,56". Use 1,234.56 or 1234.56.'),
  ).toBeVisible()
  await expect(button(page, 'Continue to import')).toBeDisabled()
  await expect(page.getByText('2 rows still need fixing.')).toBeVisible()

  await page.getByLabel('Rate, row 5').fill('500')
  await page.getByLabel('Rate, row 5').press('Enter')
  await expect(countsLine(page)).toContainText('4 ready · 1 need fixing')
  await page.getByLabel('Rate, row 7').fill('1,234.56')
  await page.getByLabel('Rate, row 7').press('Enter')
  await expect(countsLine(page)).toHaveText('5 ready · 1 heading')
  // 150,000 + 100,000 + 2 × 500 + a nil rate + 4 × 1,234.56, to the kobo.
  await expect(page.getByText(/Imported total ₦255,938\.24/)).toBeVisible()
  await expect(button(page, 'Continue to import')).toBeEnabled()
})

test('does not read damp proof, waterproofing or door frames as roofing or the frame', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'phase.xlsx', PHASE_WORDS_FILE)
  await expect(countsLine(page)).toHaveText('1 ready · 3 need fixing · 4 headings')
  await expect(page.getByText('Pick a phase.')).toHaveCount(3)
  await expect(previewRow(page, 'Long-span roof sheets')).toContainText('Roofing')
})

test('keeps equal lump sums as items and skips a collection page', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'lump.xlsx', LUMP_SUMS_FILE)
  await expect(countsLine(page)).toHaveText('3 ready · 2 headings · 2 subtotals skipped')
  await expect(page.getByText(/Imported total ₦1,800,000\b/)).toBeVisible()
  await expect(page.getByText('Rate worked out from the amount: ₦500,000.00.')).toHaveCount(2)
})

test('flags an over-long item ref and unit and a hidden character, each fixable or skippable', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'long.xlsx', LONG_AND_HIDDEN_FILE)
  await expect(countsLine(page)).toContainText('0 ready · 3 need fixing')
  await expect(page.getByText('Use 20 characters or fewer.')).toBeVisible()
  await expect(page.getByText('Use 16 characters or fewer.')).toBeVisible()
  await expect(page.getByText('Remove the hidden characters from this cell.')).toBeVisible()

  await page.getByLabel('Unit, row 4').fill('m²')
  await page.getByLabel('Unit, row 4').press('Enter')
  await expect(countsLine(page)).toContainText('1 ready · 2 need fixing')
  await page.getByLabel('Description, row 5').fill('Paint to walls')
  await page.getByLabel('Description, row 5').press('Enter')
  await expect(countsLine(page)).toContainText('2 ready · 1 need fixing')
  // The item ref isn't a cell on the page, so skipping the row is the way out.
  await page.getByRole('button', { name: 'Skip row, row 3' }).click()
  await expect(countsLine(page)).toHaveText('2 ready · 1 heading · 1 row skipped')
  await expect(button(page, 'Continue to import')).toBeEnabled()
})

test('takes the bill sheet over a cover and ignores blank rows', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await openImport(page, projectOf(fixture, LEKKI))
  await chooseFile(page, 'cover.xlsx', COVER_AND_GAPS_FILE)
  await expect(page.getByText(/cover\.xlsx · sheet “Bill 1” · 3 rows · 6 columns/)).toBeVisible()
  await expect(page.getByText('Headings are on row 3')).toBeVisible()
  await page.getByLabel('Sheet').selectOption({ label: 'Cover' })
  await expect(page.getByText(/sheet “Cover” · 1 row · /)).toBeVisible()
  await page.getByLabel('Sheet').selectOption({ label: 'Bill 1' })
  await button(page, 'Next').click()
  await expect(page.getByText('6 of 6 columns matched.', { exact: false })).toBeVisible()
  await button(page, 'Check rows').click()
  await expect(countsLine(page)).toHaveText('2 ready · 1 heading')
})

test('shows a new material, an unknown area, and lets each be put right', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'materials.csv', MATERIAL_AREA_CSV)
  await expect(countsLine(page)).toHaveText('2 ready · 1 need fixing')
  await expect(page.getByText('New material: Zebra Marble Tile')).toBeVisible()
  await page.getByRole('button', { name: 'Leave unlinked, row 3' }).click()
  await expect(page.getByText('New material: Zebra Marble Tile')).toHaveCount(0)
  await expect(countsLine(page)).toHaveText('2 ready · 1 need fixing')

  await expect(page.getByText('No area called Block Z on this project.')).toBeVisible()
  await page.getByRole('button', { name: 'Leave blank, row 4' }).click()
  await expect(countsLine(page)).toHaveText('3 ready')
})

// Bug (low): "Leave unlinked" can't be taken back on the page. Once chosen, the row shows no
// note and no Create material, though the file still names the material.
test('offers Create material again after Leave unlinked', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'materials.csv', MATERIAL_AREA_CSV)
  await page.getByRole('button', { name: 'Leave unlinked, row 3' }).click()
  await expect(page.getByRole('button', { name: 'Create material, row 3' })).toBeVisible()
})

// Bug (low): "1 columns".
test('says "1 column" for a one-column sheet', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await openImport(page, projectOf(fixture, LEKKI))
  await chooseFile(page, 'cover.xlsx', COVER_AND_GAPS_FILE)
  await page.getByLabel('Sheet').selectOption({ label: 'Cover' })
  await expect(page.getByText(/sheet “Cover” · 1 row · 1 column$/)).toBeVisible()
})

test('Mark as subtotal, Skip row and Include row move a row and its counts', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'money.xlsx', MONEY_TEXT_FILE)
  await page.getByRole('button', { name: 'Skip row, row 5' }).click()
  await expect(countsLine(page)).toContainText('3 ready · 1 need fixing')
  await expect(previewRow(page, 'Reinforcement allowance')).toContainText('Skipped')
  await page.getByRole('button', { name: 'Include row, row 5' }).click()
  await expect(countsLine(page)).toHaveText('3 ready · 2 need fixing · 1 heading')
  await page.getByRole('button', { name: 'Mark as subtotal, row 7' }).click()
  await expect(countsLine(page)).toHaveText(
    '3 ready · 1 need fixing · 1 heading · 1 subtotal skipped',
  )
  await page.getByRole('button', { name: 'Mark as item, row 7' }).click()
  await expect(countsLine(page)).toHaveText('3 ready · 2 need fixing · 1 heading')
  // A heading read as an item is a one-click fix too.
  await page.getByRole('button', { name: 'Mark as item, row 2' }).click()
  // Nothing under it keeps its bill any more, so every row needs a phase.
  await expect(countsLine(page)).toHaveText('0 ready · 6 need fixing')
})

test('Pick a phase fixes one row, or every row in its bill', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'odd.xlsx', ODD_BILLS_FILE)
  await expect(countsLine(page)).toHaveText('0 ready · 4 need fixing · 2 headings')
  await page.getByLabel('Phase for row 3').selectOption({ label: 'Superstructure' })
  await page.getByRole('button', { name: 'Just row 3' }).click()
  await expect(countsLine(page)).toContainText('1 ready · 3 need fixing')
  await page.getByLabel('Phase for row 4').selectOption({ label: 'Finishing' })
  await page
    .getByRole('button', { name: 'Set Finishing for every row in “Bill No. 9: Odd works”' })
    .click()
  await expect(countsLine(page)).toContainText('3 ready · 1 need fixing')
  await expect(previewRow(page, 'Odd item three')).toContainText('Finishing')
})

// Bug: the counts line and the Import step subtract headings and subtotals from the skipped
// count, but the server's `skipped` only counts rows a person skipped (countBoqImport), so one
// skipped row beside one heading shows nothing.
test('counts a skipped row in the preview and on the Import step', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, LEKKI), 'money.xlsx', MONEY_TEXT_FILE)
  await page.getByRole('button', { name: 'Skip row, row 5' }).click()
  await page.getByRole('button', { name: 'Skip row, row 7' }).click()
  await expect(countsLine(page)).toHaveText('3 ready · 1 heading · 2 rows skipped')
  await button(page, 'Continue to import').click()
  await expect(page.getByText('Rows skipped').locator('xpath=following-sibling::dd')).toHaveText(
    '2',
  )
})
