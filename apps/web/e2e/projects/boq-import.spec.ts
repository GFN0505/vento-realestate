import { openImport, pickFile, QS_FILE, SAMPLE_CSV, XLSX_TYPE } from '../support/boq-import'
import { openCostsTab } from '../support/costs'
import { setReleaseOverride, setRole } from '../support/fixtures'
import { expect, PROJECT_NAMES, projectOf, test, toastOf } from '../support/projects'

// J-PRJ-01 step 4: Import BoQ end to end (plan §9, decision 0033). The file is read in the
// browser; the server stages the mapped cells, checks them, and writes nothing until Import.

const nextButton = (page: import('@playwright/test').Page, name: string) =>
  page.getByRole('button', { name, exact: true })

test('imports a QS file: sheet and heading row found, columns mapped, rows fixed, imported, then undone', async ({
  fixture,
  signIn,
}) => {
  test.setTimeout(120_000)
  const page = await signIn('pm')
  const lekki = projectOf(fixture, PROJECT_NAMES.lekki)
  await openCostsTab(page, lekki, PROJECT_NAMES.lekki, 'boq')
  await expect(page.getByText("No BoQ yet. Import the QS's Excel file or add items.")).toBeVisible()
  await page.getByRole('link', { name: 'Import BoQ' }).first().click()
  await expect(page.getByRole('heading', { name: 'Import BoQ', level: 1 })).toBeVisible()

  // Upload: the bill sheet is chosen over the cover, the heading row found under the title block.
  await pickFile(page, 'LP-BoQ-rev2.xlsx', QS_FILE, XLSX_TYPE)
  await expect(
    page.getByText(/LP-BoQ-rev2\.xlsx · sheet “Bill of quantities” · 10 rows · 7 columns/),
  ).toBeVisible()
  await expect(page.getByText('Headings are on row 4')).toBeVisible()
  await nextButton(page, 'Next').click()

  // Map columns: every heading matched.
  await expect(page.getByText('7 of 7 columns matched.', { exact: false })).toBeVisible()
  await expect(page.getByLabel('Field for Rate (₦)')).toHaveValue('rate')
  await nextButton(page, 'Check rows').click()

  // Preview & fix.
  await expect(page).toHaveURL(/step=preview&job=/)
  const counts = page.getByRole('status').filter({ hasText: 'ready' }).first()
  await expect(counts).toContainText('need fixing')
  await page.getByLabel('Show only rows that need fixing').check()
  // One bill heading Vento Real Estate couldn't place: set its phase once for every row under it.
  await page.getByLabel('Phase for row 6').selectOption({ label: 'Superstructure' })
  await page
    .getByRole('button', { name: 'Set Superstructure for every row in “Bill No. 1: Odd works”' })
    .click()
  await expect(counts).toContainText('1 need fixing')
  await expect(page.getByLabel('Phase for row 8')).toHaveCount(0)
  // The rate typed with a letter O, fixed in its outlined cell.
  const rate = page.getByLabel('Rate, row 8')
  await rate.fill('1150000')
  await rate.press('Enter')
  await expect(counts).not.toContainText('need fixing')
  // A lump sum read as a subtotal of the rows above: Mark as item.
  await page.getByLabel('Show only rows that need fixing').uncheck()
  const dewatering = page
    .getByRole('row')
    .or(page.getByRole('listitem'))
    .filter({ hasText: 'Dewatering' })
    .first()
  await expect(page.getByText('Read as a subtotal of the rows above.')).toBeVisible()
  await page.getByRole('button', { name: 'Mark as item, row 13' }).click()
  await expect(dewatering).toContainText('Ready')
  await expect(page.getByText(/File total .* · Imported total ₦61,790,000/)).toBeVisible()
  await nextButton(page, 'Continue to import').click()

  // Import.
  await expect(
    page.getByRole('heading', { name: `Ready to import 7 items into ${PROJECT_NAMES.lekki}` }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Import 7 items' }).click()
  await expect(toastOf(page, 'BoQ imported · 7 items')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible()
  const budgets = page.getByRole('list', { name: 'Phase budgets now' })
  await expect(budgets).toContainText('Substructure₦47,490,000')
  await expect(budgets).toContainText('Superstructure₦14,300,000')

  await page.getByRole('link', { name: 'View BoQ' }).click()
  await expect(page.getByText('₦61,790,000 · 7 items')).toBeVisible()

  // Undo from the history.
  await page.getByRole('button', { name: 'More BoQ actions' }).click()
  await page.getByRole('menuitem', { name: 'Import history' }).click()
  const history = page.getByRole('dialog', { name: 'Import history' })
  await expect(history).toContainText('LP-BoQ-rev2.xlsx')
  await history.getByRole('button', { name: 'Undo' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Undo this import?' })
  await expect(confirm).toContainText('Removes the 7 items it added.')
  await confirm.getByRole('button', { name: 'Remove 7 items' }).click()
  await expect(toastOf(page, /^Import undone/)).toBeVisible()
  await expect(history).toContainText(/Undone/)
  await page.keyboard.press('Escape')
  await expect(page.getByText("No BoQ yet. Import the QS's Excel file or add items.")).toBeVisible()
})

test('imports a .csv, keeps the job across a reload, and Undo from the summary removes it', async ({
  fixture,
  signIn,
}) => {
  test.setTimeout(90_000)
  const page = await signIn('pm')
  const lekki = projectOf(fixture, PROJECT_NAMES.lekki)
  await openImport(page, lekki)
  await pickFile(page, 'sample.csv', SAMPLE_CSV, 'text/csv')
  await expect(page.getByText('Headings are on row 4')).toBeVisible()
  await nextButton(page, 'Next').click()
  await nextButton(page, 'Check rows').click()
  await expect(page.getByRole('status').filter({ hasText: '3 ready' }).first()).toBeVisible()

  await page.reload()
  await expect(page.getByRole('status').filter({ hasText: '3 ready' }).first()).toBeVisible()
  await nextButton(page, 'Continue to import').click()
  await page.getByRole('button', { name: 'Import 3 items' }).click()
  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible()
  await page.getByRole('button', { name: 'Undo import' }).click()
  await page
    .getByRole('alertdialog', { name: 'Undo this import?' })
    .getByRole('button', { name: 'Remove 3 items' })
    .click()
  await expect(page.getByRole('heading', { name: 'Import undone' })).toBeVisible()
})

test('refuses a file over 5,000 rows before anything is sent', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await openImport(page, projectOf(fixture, PROJECT_NAMES.lekki))
  const lines = [
    'Description,Unit,Qty,Rate',
    ...Array.from({ length: 5001 }, (_, i) => `Item ${i + 1},nr,1,100`),
  ]
  await pickFile(page, 'big.csv', Buffer.from(lines.join('\n')), 'text/csv')
  await expect(
    page.getByText('This file has 5,001 rows. Import up to 5,000 at a time.'),
  ).toBeVisible()
  await expect(nextButton(page, 'Next')).toBeDisabled()
})

test('says what is wrong with a file it cannot take', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await openImport(page, projectOf(fixture, PROJECT_NAMES.lekki))
  await pickFile(page, 'plan.pdf', Buffer.from('%PDF-1.4'), 'application/pdf')
  await expect(page.getByText('Choose an .xlsx or .csv file.')).toBeVisible()
  await expect(nextButton(page, 'Next')).toBeDisabled()
})

test('leaving mid-import asks first; Stay keeps it, Leave discards it', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const lekki = projectOf(fixture, PROJECT_NAMES.lekki)
  await openImport(page, lekki)
  await pickFile(page, 'sample.csv', SAMPLE_CSV, 'text/csv')
  await nextButton(page, 'Next').click()
  await nextButton(page, 'Check rows').click()
  await expect(page).toHaveURL(/step=preview/)

  await page.getByRole('link', { name: PROJECT_NAMES.lekki }).click()
  const ask = page.getByRole('alertdialog', { name: 'Leave this import?' })
  await ask.getByRole('button', { name: 'Stay' }).click()
  await expect(page).toHaveURL(/import-boq/)
  await page.getByRole('link', { name: PROJECT_NAMES.lekki }).click()
  await ask.getByRole('button', { name: 'Leave and discard' }).click()
  await expect(page.getByRole('heading', { name: PROJECT_NAMES.lekki, level: 1 })).toBeVisible()
})

test('Import is off while offline, and says so', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await openImport(page, projectOf(fixture, PROJECT_NAMES.lekki))
  await pickFile(page, 'sample.csv', SAMPLE_CSV, 'text/csv')
  await nextButton(page, 'Next').click()
  await nextButton(page, 'Check rows').click()
  await nextButton(page, 'Continue to import').click()
  await page.context().setOffline(true)
  await expect(page.getByText("You're offline. Import when you're back online.")).toBeVisible()
  await expect(page.getByRole('button', { name: 'Import 3 items' })).toBeDisabled()
  await page.context().setOffline(false)
})

test('without Excel import, the BoQ has no Import BoQ and the page is not found; adding items still works', async ({
  fixture,
  signIn,
}) => {
  setReleaseOverride(fixture.organizationId, 'platform.import', 'off')
  const page = await signIn('pm')
  const lekki = projectOf(fixture, PROJECT_NAMES.lekki)
  await openCostsTab(page, lekki, PROJECT_NAMES.lekki, 'boq')
  await expect(page.getByRole('link', { name: 'Import BoQ' })).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: 'Add item' }).locator('visible=true').first(),
  ).toBeVisible()
  await page.goto(`/projects/${lekki}/import-boq`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("We can't find that page")
})

test('a viewer sees the import history but has no Import BoQ', async ({ fixture, signIn }) => {
  setRole(fixture.members.sales.email, 'viewer')
  const page = await signIn('sales')
  const victoria = projectOf(fixture, PROJECT_NAMES.victoria)
  await openCostsTab(page, victoria, PROJECT_NAMES.victoria, 'boq')
  await expect(page.getByRole('link', { name: 'Import BoQ' })).toHaveCount(0)
  await page.getByRole('button', { name: 'More BoQ actions' }).click()
  await page.getByRole('menuitem', { name: 'Import history' }).click()
  const history = page.getByRole('dialog', { name: 'Import history' })
  await expect(history).toContainText('VG2-BoQ-rev3.xlsx')
  await expect(history.getByRole('button', { name: 'Undo' })).toHaveCount(0)
})
