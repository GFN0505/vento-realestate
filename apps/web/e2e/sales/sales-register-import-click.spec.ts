import { pickFile } from '../support/boq-import'
import { expect, expectNoSidewaysScroll, isPhone, test } from '../support/buyers-click'
import { expectAccessible, REGISTER_CSV, step, toPreview } from '../support/register-import'
import { GARDENS, gardensOf } from '../support/sales'
import { sql } from '../support/sql'

// Every button on every step of Import sales register, in dark mode at 1280 and 375 px, then
// leaving mid-way, the history's waiting import, and an Undo refused because a sale moved on.

test.setTimeout(240_000)
test.use({ actionTimeout: 20_000 })

test('every button on every step, in dark mode', async ({ fixture, signInAt }, testInfo) => {
  const page = await signInAt('owner', 'dark')
  const gardens = gardensOf(fixture)
  await page.goto(`/sales/units?project=${gardens}`)
  await page.getByRole('button', { name: 'More units actions' }).click()
  await page.getByRole('menuitem', { name: 'Import sales register' }).click()
  await expect(page.getByRole('heading', { name: 'Import sales register', level: 1 })).toBeVisible()

  // Upload: the template, a file, another file.
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download template' }).click()
  expect((await download).suggestedFilename()).toBe('sales-register-template.csv')
  await pickFile(page, 'first.csv', REGISTER_CSV, 'text/csv')
  await expect(page.getByText(/first\.csv/)).toBeVisible()
  await pickFile(page, 'gardens-register.csv', REGISTER_CSV, 'text/csv')
  await expect(page.getByText(/gardens-register\.csv/)).toBeVisible()
  await expectAccessible(page)
  await step(page, 'Next').click()

  // Map: Back keeps the file; a field picked by hand.
  await step(page, 'Back').click()
  await expect(page.getByText(/gardens-register\.csv/)).toBeVisible()
  await step(page, 'Next').click()
  await page.getByLabel('Field for Country').selectOption('')
  await expect(page.getByText('12 of 13 columns matched.', { exact: false })).toBeVisible()
  await page.getByLabel('Field for Country').selectOption('country')
  await expectAccessible(page)
  await step(page, 'Check rows').click()

  // Preview: row fixes, then group fixes.
  const strip = page.getByRole('status').filter({ hasText: 'ready' }).first()
  await expect(strip).toContainText('11 need fixing')
  await expectAccessible(page)
  const fixes = page.getByRole('list', { name: 'Fix many rows at once' })
  await fixes.getByRole('button', { name: 'Create type Terrace 4-bed' }).click()
  await fixes.getByRole('button', { name: 'Create type Semi-detached 3-bed' }).click()
  await page.getByLabel('Show only rows that need fixing').check()
  await page.getByLabel('Paid as at, row 4').locator('visible=true').fill('2026-11-30')
  await page.getByRole('button', { name: 'Use date' }).locator('visible=true').first().click()
  await expect(page.getByLabel('Paid as at, row 4')).toHaveCount(0)
  await page.getByLabel('Block for row 11').locator('visible=true').selectOption('blank')
  await expect(page.getByLabel('Block for row 11')).toHaveCount(0)
  await fixes.getByRole('button', { name: /^Use \d+ \w+ \d{4}$/ }).click()
  await page.getByRole('button', { name: 'Skip row 12' }).locator('visible=true').click()
  await expect(strip).not.toContainText('need fixing')
  await page.getByLabel('Show only rows that need fixing').uncheck()
  await page.getByRole('button', { name: 'Include row 12' }).locator('visible=true').click()
  await expect(strip).toContainText('1 need fixing')
  await page.getByRole('button', { name: 'Skip row 12' }).locator('visible=true').click()
  await expect(strip).toContainText('1 skipped')
  await expectNoSidewaysScroll(page)
  await step(page, 'Continue to import').click()

  // Import: Back, again, offline, then Import.
  const importButton = page.getByRole('button', { name: 'Import 10 rows' }).locator('visible=true')
  await page.getByRole('button', { name: 'Back', exact: true }).locator('visible=true').click()
  await expect(strip).toBeVisible()
  await step(page, 'Continue to import').click()
  await expectAccessible(page)
  await page.context().setOffline(true)
  await expect(page.getByText("You're offline. Import when you're back online.")).toBeVisible()
  await expect(importButton).toBeDisabled()
  await page.context().setOffline(false)
  await expect(importButton).toBeEnabled()
  if (isPhone(testInfo)) {
    // The phone's action sits in reach at the bottom of the screen.
    const box = await importButton.boundingBox()
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan(700)
  }
  await importButton.click()
  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible()
  await expectAccessible(page)

  // Summary: Undo, kept; View units.
  await page.getByRole('button', { name: 'Undo import' }).click()
  await page
    .getByRole('alertdialog', { name: 'Undo this import?' })
    .getByRole('button', { name: 'Keep import' })
    .click()
  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible()
  await page.getByRole('link', { name: 'Open Buyers' }).click()
  await expect(page).toHaveURL(/\/sales\/buyers\?.*kyc=not_collected/)
  await page.goBack()
  await page.getByRole('link', { name: 'View units' }).click()
  await expect(page.getByRole('heading', { name: 'Units', level: 1 })).toBeVisible()
  await expect(page.getByText('A-01').first()).toBeVisible()

  // A sale changed since: Undo is refused, naming it.
  sql(
    `update subscriptions set version = version + 1 where organization_id = $1 and import_job_id =
      (select id from import_jobs where organization_id = $1 and file_name = $2)`,
    [fixture.organizationId, 'gardens-register.csv'],
  )
  await page.getByRole('button', { name: 'More units actions' }).click()
  await page.getByRole('menuitem', { name: 'Import history' }).click()
  const history = page.getByRole('dialog', { name: 'Import history' })
  await history.getByRole('button', { name: 'Undo import gardens-register.csv' }).click()
  await page
    .getByRole('alertdialog', { name: 'Undo this import?' })
    .getByRole('button', { name: 'Undo import' })
    .click()
  await expect(history.getByText(/^SUB-\d+ has changed since the import/)).toBeVisible()
  if (!isPhone(testInfo)) await expectAccessible(page)
})

test('leaving mid-way asks; the history keeps a waiting import to continue or cancel', async ({
  fixture,
  signInAt,
}) => {
  const page = await signInAt('owner')
  const gardens = gardensOf(fixture)
  await toPreview(page, gardens)
  const url = page.url()

  // Leave: Stay keeps everything.
  await page.getByRole('link', { name: GARDENS, exact: true }).click()
  const leave = page.getByRole('alertdialog', { name: 'Leave this import?' })
  await leave.getByRole('button', { name: 'Stay' }).click()
  await expect(page).toHaveURL(url)

  // A reload or another page keeps the job: the history offers Continue.
  await page.goto(`/sales/units?project=${gardens}`)
  await page.getByRole('button', { name: 'More units actions' }).click()
  await page.getByRole('menuitem', { name: 'Import history' }).click()
  const history = page.getByRole('dialog', { name: 'Import history' })
  await expect(history).toContainText('Not finished')
  await history.getByRole('link', { name: 'Continue gardens-register.csv' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'need fixing' }).first()).toBeVisible()

  // Cancel from the history: Keep it, then Cancel import.
  await page.goto(`/sales/units?project=${gardens}&sheet=imports`)
  await history.getByRole('button', { name: 'Cancel import gardens-register.csv' }).click()
  const cancel = page.getByRole('alertdialog', { name: 'Cancel this import?' })
  await cancel.getByRole('button', { name: 'Keep it' }).click()
  await expect(history).toContainText('Not finished')
  await history.getByRole('button', { name: 'Cancel import gardens-register.csv' }).click()
  await cancel.getByRole('button', { name: 'Cancel import' }).click()
  await expect(history.getByText('Not finished', { exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // Leave and discard.
  await toPreview(page, gardens, 'second.csv')
  const second = page.url()
  await page.getByRole('link', { name: GARDENS, exact: true }).click()
  await leave.getByRole('button', { name: 'Leave and discard' }).click()
  await expect(page.getByRole('heading', { name: 'Units', level: 1 })).toBeVisible()
  // The discarded job is gone: its address says so.
  await page.goto(second)
  await expect(page.getByText('This import was cancelled. Choose the file again.')).toBeVisible()
})
