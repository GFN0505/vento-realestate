import type { Page } from '@playwright/test'
import { toastOf } from '../support/projects'
import {
  expect,
  openTab,
  PROJECT_NAMES,
  projectOf,
  QUALITY_ISSUE,
  rpc,
  SAFETY_ISSUE,
  test,
} from '../support/site-diary-feed'

// J-PRJ-06: the project's Issues tab, an issue's sheet (?issue=), Resolve with Undo, Reopen,
// Open entry. The seeded Victoria Gardens Phase 2 has a safety issue open for 3 days (Block B,
// with a photo) and a quality issue Kunle resolved; issues are raised only inside diary entries.

test.setTimeout(120_000)

const issueSheet = (page: Page) =>
  page.getByRole('dialog').filter({ has: page.getByRole('region', { name: 'Issue' }) })
const issueRow = (page: Page, text: string) =>
  page.getByRole('list', { name: 'Open issues' }).getByRole('listitem').filter({ hasText: text })
const chip = (page: Page, name: 'Open' | 'Resolved' | 'All') =>
  page.getByRole('group', { name: 'Show' }).getByRole('button', { name, exact: true })

type IssueRow = { id: string; description: string }

async function issueId(page: Page, projectId: string, description: string) {
  const list = await rpc<{ items: IssueRow[] }>(page, 'projects/issues/list', {
    projectId,
    status: 'all',
    pageSize: 100,
  })
  const found = list.items.find((i) => i.description === description)
  if (!found) throw new Error(`no issue "${description}"`)
  return found.id
}

test.describe('the Issues tab', () => {
  test('lists the open safety issue first in words, with its area, age and who raised it', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')

    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'issues')

    const row = issueRow(page, SAFETY_ISSUE)
    await expect(issueRow(page, '')).toHaveCount(1)
    await expect(row).toContainText('Safety')
    await expect(row).toContainText('Block B · Raised by Halima Yusuf')
    await expect(row).toContainText('Open 3 days')
    await expect(page.getByText('1 open · 1 safety')).toBeVisible()
    await expect(chip(page, 'Open')).toHaveAttribute('aria-pressed', 'true')
  })

  test('Resolved shows the quality issue with who resolved it, and All shows both', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'issues')

    await chip(page, 'Resolved').click()

    await expect(page).toHaveURL(/status=resolved/)
    await expect(issueRow(page, QUALITY_ISSUE)).toContainText('Resolved by Kunle Ojo')
    await expect(issueRow(page, '')).toHaveCount(1)
    await chip(page, 'All').click()
    await expect(issueRow(page, '')).toHaveCount(2)
  })

  test('filters by kind, and says so when no issue of that kind is open', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'issues', '&status=all')
    await expect(issueRow(page, '')).toHaveCount(2)

    await page.getByLabel('Kind of issue').selectOption({ label: 'Quality' })

    await expect(page).toHaveURL(/type=quality/)
    await expect(issueRow(page, '')).toHaveCount(1)
    await expect(issueRow(page, QUALITY_ISSUE)).toBeVisible()
    await chip(page, 'Open').click()
    await expect(page.getByText('No issues of this kind here.')).toBeVisible()
  })

  test('says there is nothing open on a project with no issues', async ({ fixture, signIn }) => {
    const page = await signIn('pm')

    await openTab(page, projectOf(fixture, PROJECT_NAMES.parkview), 'issues')

    await expect(page.getByText('No open issues on this project.')).toBeVisible()
    await expect(
      page.getByText('Issues are raised inside a diary entry, under Report an issue.'),
    ).toBeVisible()
    await expect(page.getByText('None open')).toBeVisible()
  })

  test('shows the load error with Try again, then the list once it recovers', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    let fail = true
    await page.route('**/rpc/projects/issues/list*', (route) =>
      fail ? route.abort('failed') : route.continue(),
    )

    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'issues')

    await expect(
      page.getByText("Issues couldn't load. Check your connection and try again."),
    ).toBeVisible()
    fail = false
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(issueRow(page, SAFETY_ISSUE)).toBeVisible()
  })
})

test.describe('an issue', () => {
  test("opens in a sheet with what's wrong, its photo, who raised it and Open entry", async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'issues')

    await issueRow(page, SAFETY_ISSUE).getByRole('button').click()

    const sheet = issueSheet(page)
    await expect(page).toHaveURL(/issue=/)
    await expect(sheet.getByText(SAFETY_ISSUE)).toBeVisible()
    await expect(sheet.getByText(/^Raised by Halima Yusuf, /)).toBeVisible()
    await expect(sheet.getByRole('img', { name: `Issue: ${SAFETY_ISSUE}` })).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Open entry' })).toBeVisible()
  })

  test('resolves at once, with a toast and then who resolved it and Reopen', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'issues')
    await issueRow(page, SAFETY_ISSUE).getByRole('button').click()

    await issueSheet(page).getByRole('button', { name: 'Resolve' }).click()

    await expect(toastOf(page, 'Issue resolved')).toBeVisible()
    await expect(issueSheet(page).getByText(/^Resolved by Kunle Ojo, /)).toBeVisible()
    await expect(issueSheet(page).getByRole('button', { name: 'Reopen' })).toBeVisible()
  })

  test('Undo in the toast reopens the issue while its sheet is still open', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'issues')
    await issueRow(page, SAFETY_ISSUE).getByRole('button').click()
    await issueSheet(page).getByRole('button', { name: 'Resolve' }).click()
    await expect(toastOf(page, 'Issue resolved')).toBeVisible()

    await page.getByRole('button', { name: 'Undo' }).click({ timeout: 5_000 })

    await expect(toastOf(page, 'Issue reopened')).toBeVisible()
    await expect(issueSheet(page).getByRole('button', { name: 'Resolve' })).toBeVisible()
  })

  test('Undo reopens an issue resolved a moment ago once the sheet is closed', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'issues')
    await issueRow(page, SAFETY_ISSUE).getByRole('button').click()
    await issueSheet(page).getByRole('button', { name: 'Resolve' }).click()
    await expect(toastOf(page, 'Issue resolved')).toBeVisible()
    await issueSheet(page).getByRole('button', { name: 'Close' }).click()
    await expect(issueSheet(page)).toHaveCount(0)

    await page.getByRole('button', { name: 'Undo' }).click()

    await expect(toastOf(page, 'Issue reopened')).toBeVisible()
    await expect(issueRow(page, SAFETY_ISSUE)).toBeVisible()
  })

  test('leaves the Open list once resolved, and Reopen from Resolved brings it back', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'issues')
    await issueRow(page, SAFETY_ISSUE).getByRole('button').click()
    await issueSheet(page).getByRole('button', { name: 'Resolve' }).click()
    await expect(toastOf(page, 'Issue resolved')).toBeVisible()
    await issueSheet(page).getByRole('button', { name: 'Close' }).click()
    await expect(issueSheet(page)).toHaveCount(0)
    await expect(page.getByText('No open issues on this project.')).toBeVisible()

    await chip(page, 'Resolved').click()
    await issueRow(page, SAFETY_ISSUE).getByRole('button').click()
    await issueSheet(page).getByRole('button', { name: 'Reopen' }).click()

    await expect(toastOf(page, 'Issue reopened')).toBeVisible()
    await issueSheet(page).getByRole('button', { name: 'Close' }).click()
    await chip(page, 'Open').click()
    await expect(issueRow(page, SAFETY_ISSUE)).toBeVisible()
  })

  test('reopens a resolved issue that was resolved before, and the open count follows', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'issues', '&status=resolved')
    await issueRow(page, QUALITY_ISSUE).getByRole('button').click()

    await issueSheet(page).getByRole('button', { name: 'Reopen' }).click()

    await expect(toastOf(page, 'Issue reopened')).toBeVisible()
    await issueSheet(page).getByRole('button', { name: 'Close' }).click()
    await chip(page, 'Open').click()
    await expect(issueRow(page, '')).toHaveCount(2)
    await expect(page.getByText('2 open · 1 safety, 1 quality')).toBeVisible()
  })

  test('Open entry shows the diary entry that raised it, with its issue card', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'issues')
    await issueRow(page, SAFETY_ISSUE).getByRole('button').click()

    await issueSheet(page).getByRole('button', { name: 'Open entry' }).click()

    await expect(page).toHaveURL(/entry=/)
    await expect(page).not.toHaveURL(/issue=/)
    const entry = page.getByRole('dialog').filter({ hasText: 'Saved on the phone' })
    await expect(entry.getByText('Scaffold check before the second-floor blockwork')).toBeVisible()
    await expect(entry.getByRole('region', { name: 'Issue' })).toContainText(SAFETY_ISSUE)
  })

  test('opens from a shared ?issue= link in a new tab, and says so for one that is not there', async ({
    fixture,
    signIn,
  }) => {
    const id = projectOf(fixture, PROJECT_NAMES.victoria)
    const first = await signIn('pm')
    await first.goto('/')
    const issue = await issueId(first, id, SAFETY_ISSUE)

    // A shared link opened cold, in a new tab of the same signed-in person.
    const second = await first.context().newPage()
    await second.goto(`/projects/${id}?tab=issues&issue=${issue}`)
    await expect(issueSheet(second).getByText(SAFETY_ISSUE)).toBeVisible()
    await second.goto(`/projects/${id}?tab=issues&issue=0195f3a0-0000-7000-8000-000000000000`)

    await expect(
      second.getByText("This issue isn't available. It may be in a project you can't see."),
    ).toBeVisible()
  })

  test('opens for Halima from the same link, and she can resolve it too', async ({
    fixture,
    signIn,
  }) => {
    const id = projectOf(fixture, PROJECT_NAMES.victoria)
    const kunle = await signIn('pm')
    await kunle.goto('/')
    const issue = await issueId(kunle, id, SAFETY_ISSUE)
    const halima = await signIn('engineer')

    await halima.goto(`/projects/${id}?tab=issues&issue=${issue}`)

    await expect(issueSheet(halima).getByText(SAFETY_ISSUE)).toBeVisible()
    await issueSheet(halima).getByRole('button', { name: 'Resolve' }).click()
    await expect(toastOf(halima, 'Issue resolved')).toBeVisible()
  })

  test('hides Resolve while offline, and brings it back online', async ({ fixture, signIn }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'issues')
    await issueRow(page, SAFETY_ISSUE).getByRole('button').click()
    await expect(issueSheet(page).getByRole('button', { name: 'Resolve' })).toBeVisible()

    await page.context().setOffline(true)
    await expect(issueSheet(page).getByRole('button', { name: 'Resolve' })).toHaveCount(0)
    await page.context().setOffline(false)

    await expect(issueSheet(page).getByRole('button', { name: 'Resolve' })).toBeVisible()
  })

  test('refuses Resolve when its entry was archived meanwhile, and the issue leaves the list', async ({
    fixture,
    signIn,
  }) => {
    const id = projectOf(fixture, PROJECT_NAMES.victoria)
    const page = await signIn('pm')
    await openTab(page, id, 'issues')
    await issueRow(page, SAFETY_ISSUE).getByRole('button').click()
    await expect(issueSheet(page).getByRole('button', { name: 'Resolve' })).toBeVisible()
    const other = await page.context().newPage()
    await other.goto('/')
    const entry = await rpc<{ items: { id: string; issue: unknown }[] }>(
      other,
      'projects/diary/list',
      { projectId: id, filter: 'issues', pageSize: 30 },
    )
    const raised = entry.items.find((e) => JSON.stringify(e.issue).includes('safety'))
    if (!raised) throw new Error('the safety entry is missing')
    await rpc(other, 'projects/diary/archive', { id: raised.id })

    await issueSheet(page).getByRole('button', { name: 'Resolve' }).click()

    await expect(toastOf(page, /archived/)).toBeVisible()
    await issueSheet(page).getByRole('button', { name: 'Close' }).click()
    await expect(page.getByText('No open issues on this project.')).toBeVisible()
  })
})
