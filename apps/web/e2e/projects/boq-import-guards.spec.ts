import { strToU8, unzipSync, zipSync } from 'fflate'
import { openImport, SAMPLE_CSV } from '../support/boq-import'
import { stageJob } from '../support/boq-import-api'
import { button, chooseFile, countsLine, jobIdOf, toPreview } from '../support/boq-import-flow'
import { makeXlsx } from '../support/make-xlsx'
import { expect, PROJECT_NAMES, projectOf, test } from '../support/projects'

// The guards added after review: a crafted file is refused with words, Leave really discards,
// and a job in the address that isn't this person's waiting import here is never shown as one.

const LEKKI = PROJECT_NAMES.lekki

/** About 2 KB: one cell at XFD1048576, which a reader would grow into a million-row sheet. */
function farCellFile(): Buffer {
  const base = unzipSync(new Uint8Array(makeXlsx([{ name: 'Bill', rows: [['Description']] }])))
  const zip = zipSync({
    ...base,
    'xl/worksheets/sheet1.xml': strToU8(
      '<worksheet><sheetData><row r="1048576"><c r="XFD1048576" t="s"><v>0</v></c></row></sheetData></worksheet>',
    ),
  })
  return Buffer.from(zip)
}

test('a tiny file that claims a million rows gets a message, not a crashed page', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await openImport(page, projectOf(fixture, LEKKI))
  const file = farCellFile()
  expect(file.byteLength).toBeLessThan(4_000)
  await chooseFile(page, 'far.xlsx', file)
  await expect(
    page.getByText('This file has 1,048,576 rows. Import up to 5,000 at a time.'),
  ).toBeVisible()
  await expect(button(page, 'Next')).toBeDisabled()
  // The page still works: a good file reads after it.
  await chooseFile(page, 'sample.csv', SAMPLE_CSV)
  await expect(button(page, 'Next')).toBeEnabled()
})

test('Leave and discard really discards: the history no longer shows it waiting', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const id = projectOf(fixture, LEKKI)
  await toPreview(page, id, 'sample.csv', SAMPLE_CSV)
  await page.getByRole('link', { name: LEKKI }).click()
  await page
    .getByRole('alertdialog', { name: 'Leave this import?' })
    .getByRole('button', { name: 'Leave and discard' })
    .click()
  await expect(page.getByRole('heading', { name: LEKKI, level: 1 })).toBeVisible()
  await page.goto(`/projects/${id}?tab=boq&imports=1`)
  const history = page.getByRole('dialog', { name: 'Import history' })
  await expect(
    history.getByText('No imports yet. Imported BoQs show here with Undo for 7 days.'),
  ).toBeVisible()
  await expect(history.getByText('Not finished', { exact: true })).toHaveCount(0)
})

test('your own waiting import opened on another project says so and offers a fresh start', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const lekki = projectOf(fixture, LEKKI)
  await page.goto(`/projects/${lekki}`)
  const jobId = await stageJob(page, lekki, 'lekki-only.csv')
  await page.goto(
    `/projects/${projectOf(fixture, PROJECT_NAMES.abuja)}/import-boq?step=preview&job=${jobId}`,
  )
  await expect(
    page.getByRole('alert').filter({ hasText: "This import isn't on this project." }),
  ).toBeVisible()
  await expect(countsLine(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Choose a file' }).click()
  await expect(
    page.getByRole('heading', { name: /Import the BoQ for Abuja Heights/ }),
  ).toBeVisible()
})

test('a cancelled import in the address says it was cancelled', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  const id = projectOf(fixture, LEKKI)
  await toPreview(page, id, 'sample.csv', SAMPLE_CSV)
  const jobId = jobIdOf(page)
  // A new start on the same project replaces (discards) the one before it.
  await stageJob(page, id, 'newer.csv')
  await page.goto(`/projects/${id}/import-boq?step=preview&job=${jobId}`)
  await expect(
    page
      .getByRole('alert')
      .filter({ hasText: 'This import was cancelled. Choose the file again.' }),
  ).toBeVisible()
})

test.describe('at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('every step fits the screen, and the step heading takes focus', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await toPreview(page, projectOf(fixture, LEKKI), 'sample.csv', SAMPLE_CSV)
    await expect(page.getByRole('heading', { level: 2 }).first()).toBeFocused()
    const fits = () =>
      page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    expect(await fits()).toBe(true)
    await button(page, 'Continue to import').click()
    await expect(page.getByRole('button', { name: /^Import \d+ items?$/ })).toBeVisible()
    expect(await fits()).toBe(true)
  })
})
