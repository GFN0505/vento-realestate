import type { Page } from '@playwright/test'
import { importJob, itemRows, stageJob } from '../support/boq-import-api'
import { openCostsTab } from '../support/costs'
import { setRole } from '../support/fixtures'
import { expect, PROJECT_NAMES, projectOf, test, toastOf } from '../support/projects'
import { rpc } from '../support/site-diary-feed'
import { ageImport } from '../support/sql'

// Import history and Undo (owner answers 12 and 17): the window, an item edited since, Undo
// when the window has passed, the viewer's read-only view, and what leaves the BoQ.

const LEKKI = PROJECT_NAMES.lekki

async function openHistory(page: Page, id: string) {
  await openCostsTab(page, id, LEKKI, 'boq', '&imports=1')
  return page.getByRole('dialog', { name: 'Import history' })
}

test('an empty history says so', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  const history = await openHistory(page, projectOf(fixture, LEKKI))
  await expect(
    history.getByText('No imports yet. Imported BoQs show here with Undo for 7 days.'),
  ).toBeVisible()
})

test('Undo names how many items were edited since, removes them all, and keeps hand-added ones', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const id = projectOf(fixture, LEKKI)
  await page.goto(`/projects/${id}`)
  await importJob(page, id, 'qs-rev1.csv', itemRows(3))
  // One of its items is edited, and one is added by hand.
  const list = await rpc<{
    items: { id: string; version: number }[]
    summary: { phases: { phaseId: string; phase: string }[] }
  }>(page, 'projects/boq/list', { projectId: id, page: 1, pageSize: 10 })
  const first = list.items[0]
  await rpc(page, 'projects/boq/updateItem', {
    id: first?.id,
    expectedVersion: first?.version,
    quantity: '9',
  })
  await rpc(page, 'projects/boq/addItem', {
    projectId: id,
    phaseId: list.summary.phases.find((p) => p.phase === 'substructure')?.phaseId,
    description: 'Added by hand',
    unit: 'nr',
    quantity: '1',
    rate: '1000',
  })
  const history = await openHistory(page, id)
  await expect(history).toContainText('qs-rev1.csv')
  await expect(history).toContainText('Imported')
  await history.getByRole('button', { name: 'Undo' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Undo this import?' })
  await expect(confirm).toContainText(
    'Removes the 3 items it added. 1 of them was changed since; it goes too. Items added by hand since are kept.',
  )
  await confirm.getByRole('button', { name: 'Keep import' }).click()
  await expect(history).toContainText('Imported')
  await history.getByRole('button', { name: 'Undo' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove 3 items' }).click()
  await expect(toastOf(page, /^Import undone/)).toBeVisible()
  await expect(history).toContainText('Undone')
  await expect(history.getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(
    page.getByRole('region', { name: 'BoQ' }).getByText('Added by hand').first(),
  ).toBeVisible()
})

test('once the 7 days have passed there is no Undo, and the history says when it ended', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const id = projectOf(fixture, LEKKI)
  await page.goto(`/projects/${id}`)
  const jobId = await importJob(page, id, 'old.csv', itemRows(2))
  ageImport(jobId, 8)
  const history = await openHistory(page, id)
  await expect(history).toContainText('old.csv')
  await expect(history.getByText(/Undo was available until \d{1,2} \w{3} \d{4}\./)).toBeVisible()
  await expect(history.getByRole('button', { name: 'Undo' })).toHaveCount(0)
  // The server agrees if someone tries anyway (a stale tab).
  const refused = await rpc<{ data?: { reason?: string } }>(page, 'projects/boqImport/undo', {
    jobId,
  })
  expect(refused.data?.reason).toBe('undo_expired')
})

test('a stale tab that still shows Undo is told the window has passed', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const id = projectOf(fixture, LEKKI)
  await page.goto(`/projects/${id}`)
  const jobId = await importJob(page, id, 'stale.csv', itemRows(2))
  const history = await openHistory(page, id)
  await expect(history.getByRole('button', { name: 'Undo' })).toBeVisible()
  ageImport(jobId, 8)
  await history.getByRole('button', { name: 'Undo' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove 2 items' }).click()
  await expect(toastOf(page, /Undo was available until/)).toBeVisible()
})

// Bug (low): the toast counts the items left in the import after Undo, which is 0.
test('the toast Undo right after Import removes the import', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  const id = projectOf(fixture, LEKKI)
  await page.goto(`/projects/${id}`)
  const jobId = await stageJob(page, id, 'toast.csv', itemRows(2))
  await page.goto(`/projects/${id}/import-boq?step=import&job=${jobId}`)
  await page.getByRole('button', { name: 'Import 2 items' }).click()
  await expect(toastOf(page, 'BoQ imported · 2 items')).toBeVisible()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(toastOf(page, 'Import undone · 2 items left the BoQ')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Import undone' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Undo import' })).toHaveCount(0)
})

test('Undo import on the summary asks first; Keep import leaves everything as it was', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const id = projectOf(fixture, LEKKI)
  await page.goto(`/projects/${id}`)
  const jobId = await stageJob(page, id, 'summary.csv', itemRows(2))
  await page.goto(`/projects/${id}/import-boq?step=import&job=${jobId}`)
  await page.getByRole('button', { name: 'Import 2 items' }).click()
  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible()
  await expect(page.getByText(/Undo is available until/)).toBeVisible()
  await page.getByRole('button', { name: 'Undo import' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Keep import' }).click()
  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible()
  await page.getByRole('link', { name: 'View BoQ' }).click()
  await expect(page.getByText(/₦\S+ · 2 items/)).toBeVisible()
})

test('a viewer reads the history of an imported file with no Undo and no Continue', async ({
  fixture,
  signIn,
}) => {
  const owner = await signIn('owner')
  const id = projectOf(fixture, LEKKI)
  await owner.goto(`/projects/${id}`)
  await importJob(owner, id, 'viewed.csv', itemRows(2))
  await stageJob(owner, id, 'owners-waiting.csv', itemRows(2))
  setRole(fixture.members.sales.email, 'viewer')
  const viewer = await signIn('sales')
  const history = await openHistory(viewer, id)
  await expect(history).toContainText('viewed.csv')
  await expect(history.getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await expect(history.getByRole('link', { name: 'Continue' })).toHaveCount(0)
  await expect(history.getByRole('button', { name: 'Cancel import' })).toHaveCount(0)
})

test("someone else's waiting import can't be continued or cancelled by another member", async ({
  fixture,
  signIn,
}) => {
  const pm = await signIn('pm')
  const id = projectOf(fixture, LEKKI)
  await pm.goto(`/projects/${id}`)
  await stageJob(pm, id, 'pms-waiting.csv', itemRows(2))
  const owner = await signIn('owner')
  const history = await openHistory(owner, id)
  await expect(history.getByRole('link', { name: 'Continue' })).toHaveCount(0)
  await expect(history.getByRole('button', { name: 'Cancel import' })).toHaveCount(0)
})

test('the history says when it could not load, and Try again loads it', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const id = projectOf(fixture, LEKKI)
  await page.goto(`/projects/${id}`)
  await page.route('**/rpc/projects/boqImport/list*', (route) => route.abort('connectionfailed'))
  await page.goto(`/projects/${id}?tab=boq&imports=1`)
  const history = page.getByRole('dialog', { name: 'Import history' })
  await expect(history.getByText("Import history couldn't load.")).toBeVisible()
  await page.unroute('**/rpc/projects/boqImport/list*')
  await history.getByRole('button', { name: 'Try again' }).click()
  await expect(
    history.getByText('No imports yet. Imported BoQs show here with Undo for 7 days.'),
  ).toBeVisible()
})
