import type { Page } from '@playwright/test'
import { MONEY_TEXT_FILE } from '../support/boq-files'
import { openImport } from '../support/boq-import'
import { importJob, itemRows, stageJob } from '../support/boq-import-api'
import {
  button,
  chooseFile,
  countsLine,
  jobIdOf,
  previewRow,
  toPreview,
} from '../support/boq-import-flow'
import { expect, PROJECT_NAMES, projectOf, test } from '../support/projects'
import { rpc } from '../support/site-diary-feed'

// Import BoQ, Preview & fix, Import and the refusals the server gives, each reached for real
// (a second tab, a changed row, an archived project), not simulated.

const LEKKI = PROJECT_NAMES.lekki

// The page's own message. Going offline also shows the shell's offline banner, which is an
// alert too, so it's left out here.
function pageAlert(page: Page) {
  return page
    .getByRole('alert')
    .filter({ hasText: /\S/ })
    .filter({ hasNotText: 'You can keep reading' })
}

function bigCsv(rows: number, bad: number[] = []): Buffer {
  const lines = ['Description,Unit,Qty,Rate,Phase']
  for (let i = 1; i <= rows; i += 1) {
    lines.push(`Item ${i},nr,2,${bad.includes(i) ? 'abc' : 100},Substructure`)
  }
  return Buffer.from(lines.join('\n'))
}

test.describe('Preview & fix', () => {
  test('pages through the rows, keeps the page on reload, and the filter starts again at page 1', async ({
    fixture,
    signIn,
  }) => {
    test.setTimeout(90_000)
    const page = await signIn('pm')
    await toPreview(page, projectOf(fixture, LEKKI), 'big.csv', bigCsv(120, [60, 110]))
    await expect(countsLine(page)).toHaveText('118 ready · 2 need fixing')
    await expect(page.getByText('1–50 of 120')).toBeVisible()
    await expect(previewRow(page, 'Item 1')).toBeVisible()
    await page
      .getByRole('navigation', { name: 'Pages' })
      .getByRole('button', { name: 'Next' })
      .click()
    await expect(page.getByText('51–100 of 120')).toBeVisible()
    await expect(page).toHaveURL(/page=2/)
    await expect(page.getByLabel('Description, row 61')).toBeVisible()

    await page.reload()
    await expect(page.getByText('51–100 of 120')).toBeVisible()
    await expect(
      page.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name: 'Previous' }),
    ).toBeEnabled()

    await page.getByLabel('Show only rows that need fixing').check()
    await expect(page).not.toHaveURL(/page=/)
    await expect(page.getByLabel('Description, row 111')).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Pages' })).toHaveCount(0)
  })

  test('says "Nothing needs fixing." once the last problem is fixed under the filter', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await toPreview(page, projectOf(fixture, LEKKI), 'one-bad.csv', bigCsv(5, [3]))
    await page.getByLabel('Show only rows that need fixing').check()
    await page.getByLabel('Rate, row 4').fill('150')
    await page.getByLabel('Rate, row 4').press('Enter')
    await expect(button(page, 'Continue to import')).toBeEnabled()
    await page.reload()
    await expect(page.getByText('Nothing needs fixing.')).toBeVisible()
    await page.getByLabel('Show only rows that need fixing').uncheck()
    await expect(previewRow(page, 'Item 3')).toContainText('Ready')
  })

  test('keeps a value the server cannot read in its cell, with the reason beside it', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await toPreview(page, projectOf(fixture, LEKKI), 'money.xlsx', MONEY_TEXT_FILE)
    await page.getByLabel('Rate, row 5').fill('12x')
    await page.getByLabel('Rate, row 5').press('Enter')
    await expect(countsLine(page)).toHaveText('3 ready · 2 need fixing · 1 heading')
    await expect(page.getByLabel('Rate, row 5')).toHaveValue('12x')
    await expect(page.getByLabel('Rate, row 5')).toHaveAttribute('aria-invalid', 'true')
  })

  test('a row changed in another tab says so, shows the latest, and the fix can be tried again', async ({
    fixture,
    signIn,
    secondSession,
  }) => {
    const page = await signIn('pm')
    await toPreview(page, projectOf(fixture, LEKKI), 'money.xlsx', MONEY_TEXT_FILE)
    const other = await secondSession(page)
    await other.goto(page.url())
    await other.getByLabel('Rate, row 5').fill('700')
    await other.getByLabel('Rate, row 5').press('Enter')
    await expect(countsLine(other)).toContainText('4 ready')

    await page.getByLabel('Rate, row 5').fill('800')
    await page.getByLabel('Rate, row 5').press('Enter')
    await expect(
      page.getByText(
        'Someone changed this row a moment ago. The preview shows the latest; try again.',
      ),
    ).toBeVisible()
    await expect(
      page
        .getByRole('row', { name: /Reinforcement allowance/ })
        .or(page.getByRole('listitem').filter({ hasText: 'Reinforcement allowance' }))
        .first(),
    ).toContainText('₦700')
  })

  test('the footer says how many rows still need fixing and Continue stays off until none do', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await toPreview(page, projectOf(fixture, LEKKI), 'money.xlsx', MONEY_TEXT_FILE)
    await expect(page.getByText('2 rows still need fixing.')).toBeVisible()
    await page.getByRole('button', { name: 'Skip row, row 5' }).click()
    await expect(page.getByText('1 row still needs fixing.')).toBeVisible()
    await expect(button(page, 'Continue to import')).toBeDisabled()
  })
})

test.describe('Import', () => {
  test('refuses when a row stopped being ready after the page last looked', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await toPreview(page, projectOf(fixture, LEKKI), 'sample.csv', bigCsv(3))
    await button(page, 'Continue to import').click()
    const jobId = jobIdOf(page)
    await rpc(page, 'projects/boqImport/fixRow', {
      jobId,
      rowNumber: 2,
      expectedVersion: 1,
      set: { rate: 'abc' },
    })
    await page.getByRole('button', { name: 'Import 3 items' }).click()
    await expect(page.getByRole('alert').filter({ hasText: /still needs? fixing/ })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Import 3 items' })).toBeEnabled()
  })

  test('says it was already imported when another tab got there first', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await toPreview(page, projectOf(fixture, LEKKI), 'sample.csv', bigCsv(3))
    await button(page, 'Continue to import').click()
    await rpc(page, 'projects/boqImport/commit', { jobId: jobIdOf(page) })
    await page.getByRole('button', { name: 'Import 3 items' }).click()
    await expect(pageAlert(page)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Import complete' })).toHaveCount(0)
  })

  test('refuses when the project was archived meanwhile', async ({ fixture, signIn }) => {
    const owner = await signIn('owner')
    const page = await signIn('pm')
    const id = projectOf(fixture, LEKKI)
    await toPreview(page, id, 'sample.csv', bigCsv(3))
    await button(page, 'Continue to import').click()
    await rpc(owner, 'projects/archive', { id })
    await page.getByRole('button', { name: 'Import 3 items' }).click()
    await expect(pageAlert(page)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Import complete' })).toHaveCount(0)
  })

  test('keeps the Import step and its button after a failed attempt, and works when back online', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await toPreview(page, projectOf(fixture, LEKKI), 'sample.csv', bigCsv(3))
    await button(page, 'Continue to import').click()
    await page.route('**/rpc/projects/boqImport/commit*', (route) =>
      route.abort('connectionfailed'),
    )
    await page.getByRole('button', { name: 'Import 3 items' }).click()
    await expect(pageAlert(page)).toBeVisible()
    await page.unroute('**/rpc/projects/boqImport/commit*')
    await page.getByRole('button', { name: 'Import 3 items' }).click()
    await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible()
  })
})

test.describe('Check rows', () => {
  // Bug (low): the server refuses a file name with a hidden character and the page shows only
  // "Input validation failed", which doesn't say the file name is the problem.
  test('says what is wrong when the file name has a hidden character', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'bill\u202Egnp.csv', bigCsv(3))
    await button(page, 'Next').click()
    await button(page, 'Check rows').click()
    await expect(
      page.getByRole('alert').filter({ hasText: /hidden characters|file name/i }),
    ).toBeVisible()
    await expect(button(page, 'Check rows')).toBeEnabled()
  })

  // Three waiting imports a person may have are counted across projects, and a new import on the
  // same project replaces the one before it, so the three are on other projects.
  test('three waiting imports on other projects refuse a fourth, and say where to find them', async ({
    fixture,
    signIn,
  }) => {
    test.setTimeout(90_000)
    const page = await signIn('pm')
    const id = projectOf(fixture, LEKKI)
    await page.goto(`/projects/${id}`)
    for (const name of [PROJECT_NAMES.victoria, PROJECT_NAMES.parkview, PROJECT_NAMES.abuja]) {
      await stageJob(page, projectOf(fixture, name), `${name}.csv`)
    }
    await openImport(page, id)
    await chooseFile(page, 'four.csv', bigCsv(3))
    await button(page, 'Next').click()
    await button(page, 'Check rows').click()
    await expect(pageAlert(page)).toBeVisible()
    await expect(button(page, 'Check rows')).toBeEnabled()
    await page.getByRole('link', { name: 'Open import history' }).click()
    const history = page.getByRole('dialog', { name: 'Import history' })
    // Bug (medium): this is Lekki Pearl's history; the three waiting imports are elsewhere, so
    // the way out the message offers has nothing in it to cancel.
    await expect(history.getByText('Not finished', { exact: true })).not.toHaveCount(0)
  })

  test('a waiting import of your own can be continued or cancelled from Import history', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    const id = projectOf(fixture, LEKKI)
    await page.goto(`/projects/${id}?tab=boq&imports=1`)
    await stageJob(page, id, 'waiting.csv')
    await page.reload()
    const history = page.getByRole('dialog', { name: 'Import history' })
    await expect(history.getByText('waiting.csv')).toBeVisible()
    await expect(history.getByText('Not finished', { exact: true })).toBeVisible()
    await history.getByRole('button', { name: 'Cancel import' }).click()
    // It asks first: the rows are discarded for good (UI review 9).
    await page
      .getByRole('alertdialog', { name: 'Cancel this import?' })
      .getByRole('button', { name: 'Cancel import' })
      .click()
    await expect(history.getByText('Cancelled', { exact: true })).toBeVisible()
    await expect(history.getByRole('link', { name: 'Continue' })).toHaveCount(0)

    await stageJob(page, id, 'again.csv')
    await page.reload()
    await page
      .getByRole('dialog', { name: 'Import history' })
      .getByRole('link', { name: 'Continue' })
      .click()
    await expect(page).toHaveURL(/step=preview&job=/)
    await expect(countsLine(page)).toHaveText('3 ready')
  })

  test('a dropped connection while sending is retried and the check completes', async ({
    fixture,
    signIn,
  }) => {
    test.setTimeout(90_000)
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'retry.csv', bigCsv(10))
    await button(page, 'Next').click()
    let failed = 0
    await page.route('**/rpc/projects/boqImport/addRows*', (route) => {
      failed += 1
      return failed === 1 ? route.abort('connectionfailed') : route.continue()
    })
    await button(page, 'Check rows').click()
    await expect(page).toHaveURL(/step=preview/, { timeout: 30_000 })
    await expect(countsLine(page)).toHaveText('10 ready')
    expect(failed).toBeGreaterThan(1)
  })

  test('starting while offline says so, keeps the mapping, and works once back online', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openImport(page, projectOf(fixture, LEKKI))
    await chooseFile(page, 'offline.csv', bigCsv(4))
    await button(page, 'Next').click()
    await page.context().setOffline(true)
    await button(page, 'Check rows').click()
    await expect(pageAlert(page)).toBeVisible()
    await expect(page.getByLabel('Field for Description')).toHaveValue('description')
    await page.context().setOffline(false)
    await button(page, 'Check rows').click()
    await expect(countsLine(page)).toHaveText('4 ready')
  })
})

test('imports 5,000 rows and 5,000 more, then refuses the 10,001st item; timings are logged', async ({
  fixture,
  signIn,
}) => {
  test.setTimeout(300_000)
  const page = await signIn('pm')
  const id = projectOf(fixture, LEKKI)
  await openImport(page, id)
  await chooseFile(page, 'five-thousand.csv', bigCsv(5000))
  await expect(page.getByText(/five-thousand\.csv · 5,000 rows · 5 columns/)).toBeVisible()
  await expect(button(page, 'Next')).toBeEnabled()
  await button(page, 'Next').click()
  const checkStart = Date.now()
  await button(page, 'Check rows').click()
  await expect(page.getByText(/Sending rows… \d/)).toBeVisible()
  await expect(countsLine(page)).toHaveText('5,000 ready', { timeout: 120_000 })
  const checkMs = Date.now() - checkStart
  await button(page, 'Continue to import').click()
  const importStart = Date.now()
  await page.getByRole('button', { name: 'Import 5,000 items' }).click()
  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible({
    timeout: 120_000,
  })
  const importMs = Date.now() - importStart
  test.info().annotations.push({
    type: 'timing',
    description: `Check rows ${checkMs} ms, Import ${importMs} ms (5,000 rows)`,
  })

  await importJob(page, id, 'second-five-thousand.csv', itemRows(5000))
  await toPreview(page, id, 'small.csv', bigCsv(3))
  await button(page, 'Continue to import').click()
  await page.getByRole('button', { name: 'Import 3 items' }).click()
  await expect(page.getByRole('alert').filter({ hasText: /10,000/ })).toBeVisible()
})
