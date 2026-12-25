import type { Page } from '@playwright/test'
import { SAMPLE_CSV } from '../support/boq-import'
import { importJob, itemRows, stageJob } from '../support/boq-import-api'
import { button, chooseFile, countsLine } from '../support/boq-import-flow'
import { openCostsTab } from '../support/costs'
import { expect, test } from '../support/costs-roles'
import { setReleaseOverride, setRole } from '../support/fixtures'
import { notAskRow } from '../support/not-ask-row'
import { PROJECT_NAMES, projectOf } from '../support/projects'
import { rpc } from '../support/site-diary-feed'

// Who can reach Import BoQ and where (the owner's click-through rule): each role, each flag,
// an archived project, and addresses that name a job the person shouldn't be looking at.

const VG = PROJECT_NAMES.victoria
const LEKKI = PROJECT_NAMES.lekki
const notFound = (page: Page) =>
  expect(page.getByRole('heading', { level: 1 })).toHaveText("We can't find that page")

async function paletteHas(page: Page, name: string): Promise<boolean> {
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  await page.getByPlaceholder('Type a page or action').fill('Import')
  // The list filters as you type; let it settle on at least one row or the empty message.
  await expect(page.getByRole('dialog').first()).toBeVisible()
  const found = await page
    .getByRole('option', { name: new RegExp(`^${name}`) })
    .isVisible()
    .catch(() => false)
  await page.keyboard.press('Escape')
  return found
}

test.describe('⌘K Import BoQ', () => {
  test('on a project page it opens that project’s import page', async ({ fixture, signIn }) => {
    const page = await signIn('pm')
    await page.goto(`/projects/${projectOf(fixture, LEKKI)}`)
    await expect(page.getByRole('heading', { name: LEKKI, level: 1 })).toBeVisible()
    await page.getByRole('button', { name: /Search or run a command/ }).click()
    await page.getByPlaceholder('Type a page or action').fill('Import BoQ')
    await page
      .getByRole('option', { name: /^Import BoQ/ })
      .filter(notAskRow)
      .click()
    await expect(page).toHaveURL(new RegExp(`/projects/${projectOf(fixture, LEKKI)}/import-boq`))
    await expect(page.getByRole('heading', { name: 'Import BoQ', level: 1 })).toBeVisible()
  })

  test('is offered to Halima on her project', async ({ fixture, signIn }) => {
    const page = await signIn('engineer')
    await page.goto(`/projects/${projectOf(fixture, VG)}`)
    await expect(page.getByRole('heading', { name: VG, level: 1 })).toBeVisible()
    expect(await paletteHas(page, 'Import BoQ')).toBe(true)
  })

  test('is not offered to a viewer, or off a project page', async ({ fixture, signIn }) => {
    setRole(fixture.members.sales.email, 'viewer')
    const page = await signIn('sales')
    await page.goto(`/projects/${projectOf(fixture, VG)}`)
    await expect(page.getByRole('heading', { name: VG, level: 1 })).toBeVisible()
    expect(await paletteHas(page, 'Import BoQ')).toBe(false)
    const owner = await signIn('owner')
    expect(await paletteHas(owner, 'Import BoQ')).toBe(false)
  })

  test('is not offered without Excel import in the plan', async ({ fixture, signIn }) => {
    setReleaseOverride(fixture.organizationId, 'platform.import', 'off')
    const page = await signIn('owner')
    await page.goto(`/projects/${projectOf(fixture, VG)}`)
    await expect(page.getByRole('heading', { name: VG, level: 1 })).toBeVisible()
    expect(await paletteHas(page, 'Import BoQ')).toBe(false)
  })
})

test.describe('Budget vs actual with no budget', () => {
  test('offers Import BoQ, which opens the import page', async ({ fixture, signIn }) => {
    const page = await signIn('pm')
    await openCostsTab(page, projectOf(fixture, LEKKI), LEKKI, 'budget')
    await page.getByRole('link', { name: 'Import BoQ' }).click()
    await expect(page.getByRole('heading', { name: `Import the BoQ for ${LEKKI}` })).toBeVisible()
  })

  test('offers a viewer Go to BoQ instead, and no way to import', async ({ fixture, signIn }) => {
    setRole(fixture.members.sales.email, 'viewer')
    const page = await signIn('sales')
    await openCostsTab(page, projectOf(fixture, LEKKI), LEKKI, 'budget')
    await expect(page.getByRole('link', { name: 'Import BoQ' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Go to BoQ/ })).toBeVisible()
  })

  test('without Excel import offers Go to BoQ, not Import BoQ', async ({ fixture, signIn }) => {
    setReleaseOverride(fixture.organizationId, 'platform.import', 'off')
    const page = await signIn('pm')
    await openCostsTab(page, projectOf(fixture, LEKKI), LEKKI, 'budget')
    await expect(page.getByRole('link', { name: 'Import BoQ' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Go to BoQ/ })).toBeVisible()
  })
})

test.describe('flags and roles', () => {
  test('without Excel import there is no ⋯ menu, no history sheet, and the page is not found', async ({
    fixture,
    signIn,
  }) => {
    setReleaseOverride(fixture.organizationId, 'platform.import', 'off')
    const page = await signIn('owner')
    const id = projectOf(fixture, VG)
    await openCostsTab(page, id, VG, 'boq', '&imports=1')
    await expect(page.getByRole('button', { name: 'More BoQ actions' })).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: 'Import history' })).toHaveCount(0)
    await page.goto(`/projects/${id}/import-boq`)
    await notFound(page)
    const refused = await rpc<{ code?: string }>(page, 'projects/boqImport/list', {
      projectId: id,
      page: 1,
      pageSize: 20,
    })
    expect(refused.code).toBe('NOT_FOUND')
  })

  test('without Projects costs there is no Import BoQ anywhere and the page is not found', async ({
    fixture,
    signIn,
  }) => {
    setReleaseOverride(fixture.organizationId, 'projects.costs', 'off')
    const page = await signIn('owner')
    const id = projectOf(fixture, VG)
    await page.goto(`/projects/${id}`)
    await expect(page.getByRole('heading', { name: VG, level: 1 })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Import BoQ' })).toHaveCount(0)
    expect(await paletteHas(page, 'Import BoQ')).toBe(false)
    await page.goto(`/projects/${id}/import-boq`)
    await notFound(page)
  })

  test('a member without Projects (HR) finds neither the page nor its history', async ({
    fixture,
    signIn,
  }) => {
    setRole(fixture.members.finance.email, 'hr')
    const page = await signIn('finance')
    const id = projectOf(fixture, VG)
    await page.goto(`/projects/${id}/import-boq`)
    await expect(page.getByRole('heading', { name: 'Import BoQ', level: 1 })).toHaveCount(0)
    await expect(page.getByText(`Import the BoQ for ${VG}`)).toHaveCount(0)
  })

  test('the owner imports a file like the project manager', async ({ fixture, signIn }) => {
    const page = await signIn('owner')
    await page.goto(`/projects/${projectOf(fixture, LEKKI)}/import-boq`)
    await chooseFile(page, 'sample.csv', SAMPLE_CSV)
    await button(page, 'Next').click()
    await button(page, 'Check rows').click()
    await expect(countsLine(page)).toHaveText('3 ready')
    await button(page, 'Continue to import').click()
    await page.getByRole('button', { name: 'Import 3 items' }).click()
    await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible()
  })

  test('a viewer who opens the import address is told they cannot import', async ({
    fixture,
    signIn,
  }) => {
    setRole(fixture.members.sales.email, 'viewer')
    const page = await signIn('sales')
    await page.goto(`/projects/${projectOf(fixture, VG)}/import-boq`)
    await expect(
      page.getByText('You need permission to add BoQ items. Ask an owner or admin.'),
    ).toBeVisible()
    await expect(
      page.getByText(/Drop an \.xlsx or \.csv file|Choose the QS's Excel file/),
    ).toHaveCount(0)
  })
})

test.describe('an archived project', () => {
  test('has no Import BoQ, says the import page is read-only, and keeps its history readable', async ({
    fixture,
    signIn,
  }) => {
    const owner = await signIn('owner')
    const id = projectOf(fixture, LEKKI)
    await owner.goto(`/projects/${id}`)
    await importJob(owner, id, 'before-archive.csv', itemRows(2))
    await rpc(owner, 'projects/archive', { id })
    await openCostsTab(owner, id, LEKKI, 'boq')
    await expect(owner.getByRole('link', { name: 'Import BoQ' })).toHaveCount(0)
    expect(await paletteHas(owner, 'Import BoQ')).toBe(false)
    await owner.goto(`/projects/${id}/import-boq`)
    await expect(
      owner.getByText('This project is read-only, so a BoQ can’t be imported into it.'),
    ).toBeVisible()
    await openCostsTab(owner, id, LEKKI, 'boq', '&imports=1')
    const history = owner.getByRole('dialog', { name: 'Import history' })
    await expect(history).toContainText('before-archive.csv')
  })
})

test.describe('addresses that name a job', () => {
  test('a job that does not exist says so instead of showing a blank page', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await page.goto(
      `/projects/${projectOf(fixture, LEKKI)}/import-boq?step=preview&job=01a231f0-0000-7000-8000-000000000000`,
    )
    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible()
    // UI review 4: the steps start again and Choose a file is the one action.
    await expect(button(page, 'Continue to import')).toHaveCount(0)
    await expect(button(page, 'Choose a file')).toBeVisible()
  })

  test('a waiting job opened as a summary is not shown as complete', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    const id = projectOf(fixture, LEKKI)
    await page.goto(`/projects/${id}`)
    const jobId = await stageJob(page, id, 'waiting.csv', itemRows(2))
    await page.goto(`/projects/${id}/import-boq?step=summary&job=${jobId}`)
    await expect(page.getByRole('heading', { name: 'Import complete' })).toHaveCount(0)
  })

  test("another project's job is not opened through this project's address", async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    const lekki = projectOf(fixture, LEKKI)
    await page.goto(`/projects/${lekki}`)
    const jobId = await stageJob(page, lekki, 'lekki-only.csv', itemRows(2))
    await page.goto(
      `/projects/${projectOf(fixture, PROJECT_NAMES.abuja)}/import-boq?step=import&job=${jobId}`,
    )
    await expect(
      page.getByRole('heading', { name: /Ready to import 2 items into Abuja Heights/ }),
    ).toHaveCount(0)
  })

  test('a staged job opened by someone else is not found', async ({ fixture, signIn }) => {
    const pm = await signIn('pm')
    const id = projectOf(fixture, LEKKI)
    await pm.goto(`/projects/${id}`)
    const jobId = await stageJob(pm, id, 'pms.csv', itemRows(2))
    const owner = await signIn('owner')
    await owner.goto(`/projects/${id}/import-boq?step=preview&job=${jobId}`)
    await expect(owner.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible()
    await expect(owner.getByText('Item 2')).toHaveCount(0)
  })
})
