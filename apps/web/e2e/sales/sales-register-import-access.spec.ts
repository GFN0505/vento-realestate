import { pickFile } from '../support/boq-import'
import { palette } from '../support/buyers'
import { expect, setRoleOf, test } from '../support/buyers-click'
import { setReleaseOverride } from '../support/fixtures'
import { notAskRow } from '../support/not-ask-row'
import { NOT_FOUND, openRegisterImport, REGISTER_CSV, step } from '../support/register-import'
import { gardensOf } from '../support/sales'

// Who may import a sales register (owner, 14 Dec 2026): Owners and Admins with Sales and Excel
// import. A Sales member and a Viewer see the history but no way in, and the page is not found.

test.setTimeout(180_000)
test.use({ actionTimeout: 20_000 })

test('a Sales member sees the history but no Import, no ⌘K entry, and the page is not found', async ({
  fixture,
  signInAt,
}) => {
  const grace = await signInAt('sales')
  const gardens = gardensOf(fixture)
  await grace.goto(`/sales/units?project=${gardens}`)
  await expect(grace.getByRole('heading', { name: 'Units', level: 1 })).toBeVisible()
  await expect(grace.getByRole('link', { name: 'Import from Excel' })).toHaveCount(0)
  await grace.getByRole('button', { name: 'More units actions' }).click()
  await expect(grace.getByRole('menuitem', { name: 'Import sales register' })).toHaveCount(0)
  await grace.getByRole('menuitem', { name: 'Import history' }).click()
  const history = grace.getByRole('dialog', { name: 'Import history' })
  await expect(history).toContainText('No imports yet.')
  await grace.keyboard.press('Escape')
  await palette(grace, 'Import sales register')
  await expect(
    grace.getByRole('option', { name: /Import sales register/ }).filter(notAskRow),
  ).toHaveCount(0)
  await grace.keyboard.press('Escape')
  await grace.goto(`/sales/import?project=${gardens}`)
  await expect(grace.getByRole('heading', { level: 1 })).toHaveText(NOT_FOUND)
})

test('a Viewer has no Import either, and the page is not found', async ({ fixture, signInAt }) => {
  const kemi = await signInAt('auditor')
  const gardens = gardensOf(fixture)
  await kemi.goto(`/sales/units?project=${gardens}`)
  await expect(kemi.getByRole('heading', { name: 'Units', level: 1 })).toBeVisible()
  await expect(kemi.getByRole('link', { name: 'Import from Excel' })).toHaveCount(0)
  await kemi.goto(`/sales/import?project=${gardens}`)
  await expect(kemi.getByRole('heading', { level: 1 })).toHaveText(NOT_FOUND)
})

test('an Admin may import; ⌘K takes them there', async ({ fixture, signInAt }) => {
  setRoleOf(fixture.members.landLegal.email, 'admin')
  const ngozi = await signInAt('landLegal')
  const gardens = gardensOf(fixture)
  await ngozi.goto(`/sales/units?project=${gardens}`)
  await expect(ngozi.getByRole('link', { name: 'Import from Excel' })).toBeVisible()
  await palette(ngozi, 'Import sales register')
  await ngozi
    .getByRole('option', { name: /Import sales register/ })
    .filter(notAskRow)
    .click()
  await expect(
    ngozi.getByRole('heading', { name: 'Import sales register', level: 1 }),
  ).toBeVisible()
  await expect(ngozi).toHaveURL(new RegExp(`/sales/import\\?.*project=${gardens}`))
})

test('without Excel import there is no way in and the page is not found', async ({
  fixture,
  signInAt,
}) => {
  setReleaseOverride(fixture.organizationId, 'platform.import', 'off')
  const page = await signInAt('owner')
  const gardens = gardensOf(fixture)
  await page.goto(`/sales/units?project=${gardens}`)
  await expect(page.getByRole('heading', { name: 'Units', level: 1 })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Import from Excel' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'More units actions' })).toHaveCount(0)
  await page.goto(`/sales/import?project=${gardens}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(NOT_FOUND)
})

test('without Finance the Paid to date columns are locked, saying why', async ({
  fixture,
  signInAt,
}) => {
  setReleaseOverride(fixture.organizationId, 'finance', 'off')
  const page = await signInAt('owner')
  await openRegisterImport(page, gardensOf(fixture))
  await pickFile(page, 'gardens-register.csv', REGISTER_CSV, 'text/csv')
  await step(page, 'Next').click()
  await expect(
    page
      .getByText('Paid to date comes in with Finance, which isn’t on for your organization.')
      .first(),
  ).toBeVisible()
  await expect(page.getByLabel('Field for Amount paid')).toHaveValue('')
  await expect(page.getByLabel('Field for As at')).toHaveValue('')
  await expect(step(page, 'Check rows')).toBeEnabled()
})
