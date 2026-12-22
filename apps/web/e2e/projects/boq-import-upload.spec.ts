import { MONEY_TEXT_FILE } from '../support/boq-files'
import { openImport, QS_FILE, XLSX_TYPE } from '../support/boq-import'
import { button, chooseFile, countsLine } from '../support/boq-import-flow'
import { expect, PROJECT_NAMES, projectOf, test } from '../support/projects'

// Import BoQ, Upload and Map columns: every control and every refusal (owner answers 3, 18, 19).

const LEKKI = PROJECT_NAMES.lekki

test.describe('Upload', () => {
  test('refuses an older .xls file and says how to carry on', async ({ fixture, signIn }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'old-bill.xls', Buffer.from('not really excel'))
    await expect(
      page.getByText('This is an older .xls file. Open it in Excel and save it as .xlsx first.'),
    ).toBeVisible()
    await expect(button(page, 'Next')).toBeDisabled()
  })

  test('refuses an empty file, and a file with no data rows', async ({ fixture, signIn }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'empty.csv', Buffer.alloc(0))
    await expect(page.getByText('This file is empty.')).toBeVisible()
    await chooseFile(page, 'headings-only.csv', Buffer.from('Description,Unit,Qty,Rate\n'))
    await expect(page.getByText(/headings-only\.csv · 0 rows/)).toBeVisible()
    await expect(button(page, 'Next')).toBeDisabled()
  })

  test('refuses a file over 10 MB before reading it', async ({ fixture, signIn }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'huge.csv', Buffer.alloc(10 * 1024 * 1024 + 1, 'a'))
    await expect(
      page.getByText(
        'This file is over 10 MB. Split it, or remove pictures and other sheets, then try again.',
      ),
    ).toBeVisible()
    await expect(button(page, 'Next')).toBeDisabled()
  })

  test('a refusal clears when a good file follows, and a good file is replaced by Choose another file', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'plan.pdf', Buffer.from('%PDF'))
    await expect(page.getByText('Choose an .xlsx or .csv file.')).toBeVisible()
    await chooseFile(page, 'money.xlsx', MONEY_TEXT_FILE)
    await expect(page.getByText('Choose an .xlsx or .csv file.')).toHaveCount(0)
    await expect(page.getByText(/money\.xlsx · sheet “Bill of quantities”/)).toBeVisible()
    await chooseFile(page, 'qs.xlsx', QS_FILE)
    await expect(page.getByText(/qs\.xlsx · sheet “Bill of quantities” · 10 rows/)).toBeVisible()
    await expect(page.getByText(/money\.xlsx/)).toHaveCount(0)
  })

  test('takes a file dropped on the zone', async ({ fixture, signIn }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    const zone = page
      .getByText(/Drop an \.xlsx or \.csv file|Choose the QS's Excel file/)
      .locator('xpath=..')
    const data = await page.evaluateHandle(() => {
      const transfer = new DataTransfer()
      transfer.items.add(new File(['Description,Unit,Qty,Rate\nA,nr,1,10\n'], 'dropped.csv'))
      return transfer
    })
    await zone.dispatchEvent('dragover', { dataTransfer: data })
    await zone.dispatchEvent('drop', { dataTransfer: data })
    await expect(page.getByText(/dropped\.csv · 1 row · 4 columns/)).toBeVisible()
  })

  test('Change finds the heading row again, and keeps the row when the number is blank or zero', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'qs.xlsx', QS_FILE)
    await expect(page.getByText('Headings are on row 4')).toBeVisible()
    await page.getByRole('button', { name: 'Change', exact: true }).click()
    const row = page.getByLabel('Headings are on row')
    await row.fill('0')
    await row.press('Enter')
    await expect(page.getByText('Headings are on row 4')).toBeVisible()

    await page.getByRole('button', { name: 'Change', exact: true }).click()
    await page.getByLabel('Headings are on row').fill('1')
    await page.getByLabel('Headings are on row').press('Enter')
    await expect(page.getByText('Headings are on row 1')).toBeVisible()
    // Row 1 is the title, so Next lands on Map columns with nothing matched, and says so.
    await button(page, 'Next').click()
    await expect(page.getByText('Map a column to Description.')).toBeVisible()
    await expect(button(page, 'Check rows')).toBeDisabled()
  })

  test('a heading row past the end of the sheet leaves a clear way back, not a broken page', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'qs.xlsx', QS_FILE)
    await page.getByRole('button', { name: 'Change', exact: true }).click()
    await page.getByLabel('Headings are on row').fill('999')
    await page.getByLabel('Headings are on row').press('Enter')
    await expect(
      page.getByRole('heading', { name: 'Import the BoQ for Lekki Pearl' }),
    ).toBeVisible()
    await expect(button(page, 'Next')).toBeDisabled()
  })

  test('Download template gives a .csv that imports cleanly', async ({ fixture, signIn }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download template' }).click()
    const file = await download
    expect(file.suggestedFilename()).toBe('boq-template.csv')
    const path = await file.path()
    const { readFileSync } = await import('node:fs')
    const text = readFileSync(path, 'utf8')
    expect(text).toContain('Description')
    await chooseFile(page, 'boq-template.csv', Buffer.from(text, 'utf8'))
    await expect(page.getByText('Headings are on row 1')).toBeVisible()
    await button(page, 'Next').click()
    await expect(page.getByText('10 of 10 columns matched.', { exact: false })).toBeVisible()
    await button(page, 'Check rows').click()
    await expect(countsLine(page)).toBeVisible()
    // The example rows should be importable as they come, so a first try isn't a wall of errors.
    await expect(countsLine(page)).toHaveText('2 ready')
  })
})

test.describe('Map columns', () => {
  test("Don't import on a needed column says what to map, and disables Check rows", async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'qs.xlsx', QS_FILE)
    await button(page, 'Next').click()
    await expect(page.getByText('7 of 7 columns matched.', { exact: false })).toBeVisible()
    await page.getByLabel('Field for Description').selectOption({ label: "Don't import" })
    await expect(page.getByText('Map a column to Description.')).toBeVisible()
    await expect(button(page, 'Check rows')).toBeDisabled()
    await expect(page.getByText('Not imported')).toBeVisible()
    await expect(page.getByText('6 of 7 columns matched.', { exact: false })).toBeVisible()

    await page.getByLabel('Field for Rate (₦)').selectOption({ label: "Don't import" })
    await page.getByLabel('Field for Description').selectOption({ label: 'Description' })
    await expect(page.getByText('Map a column to Description.')).toHaveCount(0)
    // Amount is still mapped, so a missing rate is fine.
    await expect(button(page, 'Check rows')).toBeEnabled()
    await page.getByLabel('Field for Amount (₦)').selectOption({ label: "Don't import" })
    await expect(page.getByText('Map Unit, Quantity and Rate, or map Amount.')).toBeVisible()
    await expect(button(page, 'Check rows')).toBeDisabled()
  })

  test('choosing a field already used moves it, so no field is mapped twice', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'qs.xlsx', QS_FILE)
    await button(page, 'Next').click()
    await page.getByLabel('Field for Material').selectOption({ label: 'Description' })
    await expect(page.getByLabel('Field for Description')).toHaveValue('')
    await expect(page.getByLabel('Field for Material')).toHaveValue('description')
    await expect(page.getByText('Map a column to Description.')).toHaveCount(0)
  })

  test('Back from Map keeps the file, and Back to Upload still has it', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'qs.xlsx', QS_FILE)
    await button(page, 'Next').click()
    await page.getByLabel('Field for Material').selectOption({ label: "Don't import" })
    await button(page, 'Back').click()
    await expect(page.getByText(/qs\.xlsx · sheet/)).toBeVisible()
    await button(page, 'Next').click()
    await expect(page.getByLabel('Field for Material')).toHaveValue('')
  })

  test('reloading on Map goes back to Upload and says the file was not kept', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'qs.xlsx', QS_FILE)
    await button(page, 'Next').click()
    await expect(page).toHaveURL(/step=map/)
    await page.reload()
    await expect(
      page.getByRole('heading', { name: 'Import the BoQ for Lekki Pearl' }),
    ).toBeVisible()
    await expect(page.getByText(/aren.t kept|isn.t kept/)).toBeVisible()
    await expect(page).not.toHaveURL(/step=map/)
  })
})

test('the xlsx type constant is what the picker offers', () => {
  expect(XLSX_TYPE).toContain('spreadsheetml')
})
