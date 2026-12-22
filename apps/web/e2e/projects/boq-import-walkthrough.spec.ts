import { expect as baseExpect, type Page } from '@playwright/test'
import { QS_FILE } from '../support/boq-import'
import { importJob, itemRows, stageJob } from '../support/boq-import-api'
import { button, chooseFile, countsLine, jobIdOf, previewRow } from '../support/boq-import-flow'
import { shot } from '../support/click-through'
import { test } from '../support/costs-roles'
import { setReleaseOverride } from '../support/fixtures'
import { PROJECT_NAMES, projectOf, toastOf } from '../support/projects'

// The owner's click-through rule, as one walk per theme: every screen of the import, in the
// states a person meets, at 1280 px (desktop project) and 375 px (phone project), with no
// sideways scrolling at either. Screenshots are written only when CLICK_THROUGH_DIR is set.

const LEKKI = PROJECT_NAMES.lekki
const expect = baseExpect

/** The page never scrolls sideways: nothing is wider than the screen. */
async function fitsScreen(page: Page, where: string) {
  const [scroll, inner] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ])
  expect(scroll, `${where}: page is ${scroll}px wide on a ${inner}px screen`).toBeLessThanOrEqual(
    inner,
  )
}

for (const theme of ['light', 'dark'] as const) {
  test(`walks every import screen and state in ${theme} theme`, async ({
    fixture,
    signIn,
  }, testInfo) => {
    test.setTimeout(240_000)
    const page = await signIn('pm')
    const phone = testInfo.project.name === 'mobile'
    await page.setViewportSize(phone ? { width: 375, height: 812 } : { width: 1280, height: 800 })
    await page.addInitScript((t) => localStorage.setItem('vento-theme', t), theme)
    const id = projectOf(fixture, LEKKI)
    const at = async (name: string) => {
      await fitsScreen(page, name)
      await shot(page, `${testInfo.project.name}-${theme}-${name}`)
    }

    // The BoQ tab before any import.
    await page.goto(`/projects/${id}?tab=boq`)
    await expect(page.getByRole('link', { name: 'Import BoQ' }).first()).toBeVisible()
    await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/)
    await at('01-boq-empty')

    // Upload, empty; each refusal.
    await page.getByRole('link', { name: 'Import BoQ' }).first().click()
    await expect(
      page.getByText(/Drop an \.xlsx or \.csv file|Choose the QS's Excel file/),
    ).toBeVisible()
    await at('02-upload-empty')
    await chooseFile(page, 'old.xls', Buffer.from('x'))
    await expect(page.getByText(/older \.xls file/)).toBeVisible()
    await at('03-upload-xls-refused')
    await chooseFile(
      page,
      'big.csv',
      Buffer.from(
        [
          'Description,Unit,Qty,Rate',
          ...Array.from({ length: 5001 }, (_, i) => `Item ${i},nr,1,1`),
        ].join('\n'),
      ),
    )
    await expect(
      page.getByText('This file has 5,001 rows. Import up to 5,000 at a time.'),
    ).toBeVisible()
    await at('04-upload-too-many-rows')

    // A good file: sheet select, heading row, Change.
    await chooseFile(page, 'LP-BoQ-rev2.xlsx', QS_FILE)
    await expect(page.getByText('Headings are on row 4')).toBeVisible()
    await at('05-upload-read')
    await page.getByRole('button', { name: 'Change', exact: true }).click()
    await at('06-upload-change-heading-row')
    await page.getByLabel('Headings are on row').press('Enter')
    await expect(page.getByText('Headings are on row 4')).toBeVisible()

    // Map columns: matched, then a needed field taken away.
    await button(page, 'Next').click()
    await expect(page.getByText('7 of 7 columns matched.', { exact: false })).toBeVisible()
    await at('07-map-matched')
    await page.getByLabel('Field for Description').selectOption({ label: "Don't import" })
    await expect(page.getByText('Map a column to Description.')).toBeVisible()
    await at('08-map-problem')
    await page.getByLabel('Field for Description').selectOption({ label: 'Description' })

    // Check rows, slowed so the sending state can be seen.
    await page.route('**/rpc/projects/boqImport/addRows*', async (route) => {
      await new Promise((r) => setTimeout(r, 1500))
      await route.continue()
    })
    await button(page, 'Check rows').click()
    await expect(page.getByText(/Sending rows… /)).toBeVisible()
    await at('09-map-sending')
    await expect(page).toHaveURL(/step=preview/)
    await page.unroute('**/rpc/projects/boqImport/addRows*')

    // Preview & fix: everything, only problems, the phase choice, each quick fix.
    await expect(countsLine(page)).toContainText('need fixing')
    await at('10-preview-all')
    await page.getByLabel('Show only rows that need fixing').check()
    await at('11-preview-only-problems')
    await page.getByLabel('Phase for row 6').selectOption({ label: 'Superstructure' })
    await expect(
      page.getByRole('button', { name: /^Set Superstructure for every row/ }),
    ).toBeVisible()
    await at('12-preview-phase-chosen')
    await page
      .getByRole('button', { name: 'Set Superstructure for every row in “Bill No. 1: Odd works”' })
      .click()
    await page.getByLabel('Rate, row 8').fill('1,15O,000')
    await page.getByLabel('Rate, row 8').press('Enter')
    await at('13-preview-bad-rate-kept')
    await page.getByLabel('Rate, row 8').fill('1150000')
    await page.getByLabel('Rate, row 8').press('Enter')
    await expect(countsLine(page)).not.toContainText('need fixing')
    await page.getByLabel('Show only rows that need fixing').uncheck()
    await page.getByRole('button', { name: 'Mark as item, row 13' }).click()
    await expect(previewRow(page, 'Dewatering')).toContainText('Ready')
    await at('14-preview-all-ready')

    // Leaving asks first; Stay keeps everything.
    await page.getByRole('link', { name: LEKKI }).click()
    await expect(page.getByRole('alertdialog', { name: 'Leave this import?' })).toBeVisible()
    await at('15-leave-guard')
    await page.getByRole('button', { name: 'Stay' }).click()

    // Import: offline, then online.
    await button(page, 'Continue to import').click()
    await expect(page.getByRole('heading', { name: /Ready to import 7 items/ })).toBeVisible()
    await at('16-import-ready')
    await page.context().setOffline(true)
    await expect(page.getByText("You're offline. Import when you're back online.")).toBeVisible()
    await at('17-import-offline')
    await page.context().setOffline(false)
    await page.getByRole('button', { name: 'Import 7 items' }).click()
    await expect(toastOf(page, 'BoQ imported · 7 items')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible()
    await at('18-summary')
    await page.getByRole('button', { name: 'Undo import' }).click()
    await expect(page.getByRole('alertdialog', { name: 'Undo this import?' })).toBeVisible()
    await at('19-undo-confirm')
    await page.getByRole('button', { name: 'Keep import' }).click()

    // The BoQ tab, the ⋯ menu and the history.
    await page.getByRole('link', { name: 'View BoQ' }).click()
    await expect(page.getByText('₦61,790,000 · 7 items')).toBeVisible()
    await at('20-boq-after-import')
    await page.getByRole('button', { name: 'More BoQ actions' }).click()
    await expect(page.getByRole('menuitem', { name: 'Import history' })).toBeVisible()
    await at('21-boq-menu')
    await page.getByRole('menuitem', { name: 'Import history' }).click()
    await expect(page.getByRole('dialog', { name: 'Import history' })).toContainText(
      'LP-BoQ-rev2.xlsx',
    )
    await at('22-history-imported')
    await page.keyboard.press('Escape')

    // History variants: expired, undone, waiting, and a failed load.
    const expired = await importJob(page, id, 'expired.csv', itemRows(2, 100))
    const { ageImport } = await import('../support/sql')
    ageImport(expired, 8)
    await stageJob(page, id, 'waiting.csv', itemRows(2))
    await page.goto(`/projects/${id}?tab=boq&imports=1`)
    const history = page.getByRole('dialog', { name: 'Import history' })
    await expect(history).toContainText('waiting.csv')
    await expect(history.getByText(/Undo was available until/)).toBeVisible()
    await at('23-history-expired-and-waiting')
    await page.keyboard.press('Escape')
    await page.route('**/rpc/projects/boqImport/list*', (route) => route.abort('connectionfailed'))
    await page.goto(`/projects/${id}?tab=boq&imports=1`)
    await expect(page.getByText("Import history couldn't load.")).toBeVisible()
    await at('24-history-error')
    await page.unroute('**/rpc/projects/boqImport/list*')

    // A waiting job, resumed after a reload with the file gone.
    await page.goto(
      `/projects/${id}/import-boq?step=preview&job=${await stageJob(page, id, 'resume.csv', itemRows(2))}`,
    )
    await expect(countsLine(page)).toHaveText('2 ready')
    await page.reload()
    await expect(countsLine(page)).toHaveText('2 ready')
    await at('25-preview-after-reload')
    expect(jobIdOf(page)).toBeTruthy()
  })
}

test('the import page with Excel import off is the not-found page, on this screen size', async ({
  fixture,
  signIn,
}, testInfo) => {
  setReleaseOverride(fixture.organizationId, 'platform.import', 'off')
  const page = await signIn('pm')
  const phone = testInfo.project.name === 'mobile'
  await page.setViewportSize(phone ? { width: 375, height: 812 } : { width: 1280, height: 800 })
  await page.goto(`/projects/${projectOf(fixture, LEKKI)}/import-boq`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("We can't find that page")
  await fitsScreen(page, 'not found')
  await shot(page, `${testInfo.project.name}-flag-off-not-found`)
})
