import { expect, PROJECT_NAMES, projectFilter, projectOf, test, toastOf } from '../support/projects'

// Decision 0030: the project filter is a view filter, held in the address (?project=) and
// remembered per organization on this device. It never grants access.

const UNKNOWN_PROJECT = '0195f3a0-0000-7000-8000-000000000000'
const NOT_AVAILABLE = "That project isn't available. Showing all projects."

test("picking Victoria Gardens Phase 2 on Kunle's Home narrows the tile and queue, sets ?project=, and survives a reload", async ({
  fixture,
  signIn,
}) => {
  const id = projectOf(fixture, PROJECT_NAMES.victoria)
  const page = await signIn('pm')
  const queue = page.getByRole('list', { name: 'Your queue' })
  // All projects: the late roof slab, and the caveat that blocks sales on Abuja Heights.
  await expect(queue).toContainText('Roof slab · Block C is 12 days late')
  await expect(queue).toContainText('blocks new sales on Abuja Heights')

  await projectFilter(page).selectOption({ label: PROJECT_NAMES.victoria })

  await expect(page).toHaveURL(new RegExp(`[?&]project=${id}`))
  await expect(page.getByText(/Plan \d+% · 12 days behind/)).toBeVisible()
  await expect(queue).toContainText('Roof slab · Block C is 12 days late')
  await expect(queue).not.toContainText('Abuja Heights')
  await page.reload()
  await expect(projectFilter(page)).toHaveValue(id)
  await expect(queue).not.toContainText('Abuja Heights')
})

test('the choice is remembered on this device: coming back to Home without ?project= restores it', async ({
  fixture,
  signIn,
}) => {
  const id = projectOf(fixture, PROJECT_NAMES.victoria)
  const page = await signIn('pm')
  await projectFilter(page).selectOption({ label: PROJECT_NAMES.victoria })
  await expect(page).toHaveURL(new RegExp(`[?&]project=${id}`))

  await page.goto('/')

  await expect(page).toHaveURL(new RegExp(`[?&]project=${id}`))
  await expect(projectFilter(page)).toHaveValue(id)
})

test('choosing All projects clears the address and the memory', async ({ fixture, signIn }) => {
  const id = projectOf(fixture, PROJECT_NAMES.victoria)
  const page = await signIn('pm')
  await page.goto(`/?project=${id}`)
  await expect(projectFilter(page)).toHaveValue(id)

  await projectFilter(page).selectOption({ label: 'All projects' })
  await expect(page).not.toHaveURL(/project=/)
  await page.goto('/')

  await expect(page).not.toHaveURL(/project=/)
  await expect(projectFilter(page)).toHaveValue('')
})

test('an unknown project in the address is dropped with a neutral toast and the filter reads All projects', async ({
  signIn,
}) => {
  const page = await signIn('pm')

  await page.goto(`/?project=${UNKNOWN_PROJECT}`)

  await expect(toastOf(page, NOT_AVAILABLE).first()).toBeVisible()
  await expect(page).not.toHaveURL(/project=/)
  await expect(projectFilter(page)).toHaveValue('')
})

// The top bar mounts the filter twice (desktop and phone headers, one hidden by CSS); only one
// copy keeps the address in step, so the person gets the toast once.
test('an unknown project in the address shows exactly one toast', async ({ signIn }) => {
  const page = await signIn('pm')

  await page.goto(`/?project=${UNKNOWN_PROJECT}`)

  await expect(toastOf(page, NOT_AVAILABLE)).toHaveCount(1)
})

test("on a project's page the filter shows that project, and picking Lekki Pearl opens it", async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await page.goto(`/projects/${projectOf(fixture, PROJECT_NAMES.victoria)}`)
  await expect(projectFilter(page)).toHaveValue(projectOf(fixture, PROJECT_NAMES.victoria))

  await projectFilter(page).selectOption({ label: PROJECT_NAMES.lekki })

  await expect(page).toHaveURL(new RegExp(`/projects/${projectOf(fixture, PROJECT_NAMES.lekki)}`))
  await expect(page.getByRole('heading', { name: PROJECT_NAMES.lekki, level: 1 })).toBeVisible()
})

test("a member limited to Victoria Gardens sees only that company's projects, and the others don't exist for them", async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('limited')
  await page.goto(`/projects/${projectOf(fixture, PROJECT_NAMES.victoria)}`)
  await expect(page.getByRole('heading', { name: PROJECT_NAMES.victoria, level: 1 })).toBeVisible()

  const options = projectFilter(page).getByRole('option')
  await expect(options).toHaveText(['All projects', PROJECT_NAMES.abuja, PROJECT_NAMES.victoria])
  await page.goto('/projects')
  await expect(page.getByRole('link', { name: PROJECT_NAMES.victoria })).toBeVisible()
  await expect(page.getByRole('link', { name: PROJECT_NAMES.abuja })).toBeVisible()
  await expect(page.getByRole('link', { name: PROJECT_NAMES.parkview })).toHaveCount(0)
  await expect(page.getByRole('link', { name: PROJECT_NAMES.lekki })).toHaveCount(0)
  await page.goto(`/projects/${projectOf(fixture, PROJECT_NAMES.parkview)}`)
  await expect(
    page.getByText("This project doesn't exist, or it's in a company you can't see."),
  ).toBeVisible()
})
