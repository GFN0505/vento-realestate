import { pickFile } from '../support/boq-import'
import { expect, expectNoSidewaysScroll, isPhone, test } from '../support/buyers-click'
import { toastOf } from '../support/land'
import { expectAccessible, groupFixes, REGISTER_CSV, step } from '../support/register-import'
import { GARDENS, gardensOf } from '../support/sales'

// J-ONB-03 (sales and money): an Owner imports E2E Gardens' sales register, fixes what the check
// found, imports, opens what it made, and undoes it. Owners and Admins only (owner, 14 Dec 2026).

test.setTimeout(240_000)
test.use({ actionTimeout: 20_000 })

test('an Owner imports a sales register end to end and undoes it', async ({
  fixture,
  signInAt,
}, testInfo) => {
  const page = await signInAt('owner')
  const gardens = gardensOf(fixture)
  await page.goto(`/sales/units?project=${gardens}`)
  await page.getByRole('link', { name: 'Import from Excel' }).first().click()
  await expect(page.getByRole('heading', { name: 'Import sales register', level: 1 })).toBeVisible()
  await expect(page.getByText(`Sales register for ${GARDENS}`)).toBeVisible()
  await expect(page.getByText('Leave out ID numbers and BVNs.', { exact: false })).toBeVisible()
  await expectAccessible(page)

  // Upload.
  await pickFile(page, 'gardens-register.csv', REGISTER_CSV, 'text/csv')
  await expect(page.getByText(/gardens-register\.csv .* 11 rows · 14 columns/)).toBeVisible()
  await step(page, 'Next').click()

  // Map columns: grouped Unit · Buyer · Sale · Paid to date, every heading matched.
  await expect(page.getByText('14 of 14 columns matched.', { exact: false })).toBeVisible()
  const asAt = page.getByLabel('Field for As at')
  await expect(asAt).toHaveValue('paidAsAt')
  for (const group of ['Unit', 'Buyer', 'Sale', 'Paid to date'])
    await expect(asAt.locator(`optgroup[label="${group}"]`)).toHaveCount(1)
  await expectAccessible(page)
  await step(page, 'Check rows').click()

  // Preview & fix.
  await expect(page).toHaveURL(/step=preview&job=/)
  const strip = page.getByRole('status').filter({ hasText: 'ready' }).first()
  await expect(strip).toContainText('11 rows · 0 ready · 11 need fixing')
  // Phones keep the rounding behind a disclosure.
  if (isPhone(testInfo)) await page.getByText('How instalments are rounded').click()
  await expect(page.getByText(/Instalments follow Vento Real Estate’s schedule:/)).toBeVisible()
  await expect(
    page.getByText('Short amounts are read in full, like 85m as ₦85,000,000.00.'),
  ).toBeVisible()
  await expectAccessible(page)
  await expectNoSidewaysScroll(page)

  // Groups: two new types, Block Z, the paid-as-at date.
  const fixes = await groupFixes(page)
  await fixes.getByRole('button', { name: 'Create type Terrace 4-bed' }).click()
  await expect(fixes.getByRole('button', { name: 'Create type Terrace 4-bed' })).toHaveCount(0)
  await fixes.getByLabel('Kind for Semi-detached 3-bed').selectOption({ label: 'House' })
  await fixes.getByRole('button', { name: 'Create type Semi-detached 3-bed' }).click()
  await fixes.getByRole('button', { name: 'Use for these rows: Block Z' }).click()
  await fixes.getByRole('button', { name: /^Use \d+ \w+ \d{4}$/ }).click()
  await expect(fixes).toHaveCount(0)
  await expect(strip).toContainText('1 need fixing')
  await expect(strip).toContainText('1 already in Vento Real Estate')

  // Chidi Eze matches by phone: Not the same person, then back.
  await expect(
    page.getByText('Matches Chidi Eze · same phone').locator('visible=true'),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Buyer options, row 2' }).locator('visible=true').click()
  await page.getByRole('menuitem', { name: 'Not the same person' }).click()
  await expect(strip).not.toContainText('already in Vento Real Estate')
  await page.getByRole('button', { name: 'Use the match, row 2' }).locator('visible=true').click()
  await expect(strip).toContainText('1 already in Vento Real Estate')

  // Ebube Holdings has flagged KYC: refused, so skipped.
  await page.getByLabel('Show only rows that need fixing').check()
  await expect(page.getByText(/buyer has flagged KYC in Vento Real Estate/)).toBeVisible()
  await page.getByRole('button', { name: 'Skip row 12' }).locator('visible=true').click()
  await expect(strip).not.toContainText('need fixing')
  await expect(strip).toContainText('1 skipped')
  await page.getByLabel('Show only rows that need fixing').uncheck()
  await step(page, 'Continue to import').click()

  // Import.
  await expect(
    page.getByRole('heading', { name: `Ready to import 10 rows into ${GARDENS}` }),
  ).toBeVisible()
  await expect(page.getByText("Buyers won't be messaged.", { exact: false })).toBeVisible()
  // A-05 was allocated on paper before Vento Real Estate (Allocated on, slice 6).
  await expect(page.getByText('1 allocated before Vento Real Estate')).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('button', { name: 'Import 10 rows' }).locator('visible=true').click()
  await expect(toastOf(page, 'Sales register imported · 10 rows')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible()
  await expect(page.getByText(/5 buyers need KYC/)).toBeVisible()
  await expect(
    page.getByText('1 allocated before Vento Real Estate, with no letter.'),
  ).toBeVisible()
  await expectAccessible(page)
  await expectNoSidewaysScroll(page)

  // What it made: a sale with its paid-before line and Imported chip.
  await page.getByRole('link', { name: 'View sales' }).click()
  // The SUB line ends " · Imported" (the table: SUB-0002 · Imported; cards add unit and project).
  await expect(page.getByText(/^SUB-\d+( · [^·]+)* · Imported$/).first()).toBeVisible()
  await page
    .getByRole('link', { name: /Ifunanya Obi/ })
    .first()
    .click()
  await expect(page.getByText(/^Imported \d+ \w+ \d{4}$/)).toBeVisible()
  await expect(page.getByText(/^Sold 2 Apr 2025 · imported/)).toBeVisible()
  await expect(
    page.getByText('Imported. Instalments follow Vento Real Estate’s schedule from the sale date.'),
  ).toBeVisible()
  await expect(page.getByText('Paid before Vento Real Estate')).toBeVisible()
  await expect(page.getByText(/as at 30 Nov 2026 · imported/)).toBeVisible()
  await expect(page.getByText('Imported · no price list')).toBeVisible()
  await page.goto('/sales/buyers?kyc=not_collected')
  await expect(page.getByRole('link', { name: /^Ifunanya Obi/ }).first()).toBeVisible()

  // Undo from the Units page's history, with its confirm. A-05 reads Allocated until then.
  await page.goto(`/sales/units?project=${gardens}`)
  const a05 = page.getByRole('button', { name: /^A-05, (.+, )?Allocated, / })
  await expect(a05).toBeVisible()
  await page.getByRole('button', { name: 'More units actions' }).click()
  await page.getByRole('menuitem', { name: 'Import history' }).click()
  const history = page.getByRole('dialog', { name: 'Import history' })
  await expect(history).toContainText('gardens-register.csv')
  await history.getByRole('button', { name: 'Undo import gardens-register.csv' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Undo this import?' })
  await expect(confirm).toContainText('Buyers already in Vento Real Estate stay.')
  await confirm.getByRole('button', { name: 'Keep import' }).click()
  await expect(confirm).toHaveCount(0)
  await history.getByRole('button', { name: 'Undo import gardens-register.csv' }).click()
  await confirm.getByRole('button', { name: 'Undo import' }).click()
  await expect(toastOf(page, /^Import undone/)).toBeVisible()
  await expect(history).toContainText(/Undone/)
  // The import made A-05, so Undo removes it with its allocation.
  await expect(a05).toHaveCount(0)
  if (!isPhone(testInfo)) await expectAccessible(page)
})
