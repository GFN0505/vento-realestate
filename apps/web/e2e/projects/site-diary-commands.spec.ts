import { notAskRow } from '../support/not-ask-row'
import { runCommand } from '../support/sign-in'
import { expect, PROJECT_NAMES, projectOf, test } from '../support/site-diary-feed'

// ⌘K (plan §8): Add diary entry and Open issues, on Home and on a project's page.

test.setTimeout(120_000)

test('Add diary entry from Home opens the new entry form', async ({ signIn }) => {
  const page = await signIn('pm')

  await runCommand(page, 'Add diary entry')

  await expect(page).toHaveURL(/\/diary\/new/)
  await expect(page.getByRole('heading', { name: 'New diary entry' })).toBeVisible()
})

test("Add diary entry on a project's page opens the form on that project", async ({
  fixture,
  signIn,
}) => {
  const id = projectOf(fixture, PROJECT_NAMES.lekki)
  const page = await signIn('pm')
  await page.goto(`/projects/${id}`)
  await expect(page.getByRole('heading', { name: PROJECT_NAMES.lekki, level: 1 })).toBeVisible()

  await runCommand(page, 'Add diary entry')

  await expect(page).toHaveURL(new RegExp(`/diary/new\\?.*project=${id}`))
  await expect(page.getByRole('heading', { name: 'New diary entry' })).toBeVisible()
  await expect(page.getByText(PROJECT_NAMES.lekki).first()).toBeVisible()
})

test('Open issues from Home opens the Site diary on its Issues chip', async ({ signIn }) => {
  const page = await signIn('pm')

  await runCommand(page, 'Open issues')

  await expect(page).toHaveURL(/\/diary\?.*filter=issues/)
  await expect(
    page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Issues' }),
  ).toHaveAttribute('aria-pressed', 'true')
})

test("Open issues on a project's page opens that project's Issues tab", async ({
  fixture,
  signIn,
}) => {
  const id = projectOf(fixture, PROJECT_NAMES.victoria)
  const page = await signIn('pm')
  await page.goto(`/projects/${id}`)
  await expect(page.getByRole('heading', { name: PROJECT_NAMES.victoria, level: 1 })).toBeVisible()

  await runCommand(page, 'Open issues')

  await expect(page).toHaveURL(/tab=issues/)
  await expect(page.getByRole('tab', { name: 'Issues' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('list', { name: 'Open issues' })).toContainText('Block B')
})

test('Halima has both commands too', async ({ signIn }) => {
  const page = await signIn('engineer')
  await page.getByRole('button', { name: /Search or run a command/ }).click()

  await expect(
    page.getByRole('option', { name: 'Add diary entry', exact: true }).filter(notAskRow),
  ).toBeVisible()
  await expect(
    page.getByRole('option', { name: 'Open issues', exact: true }).filter(notAskRow),
  ).toBeVisible()
})
