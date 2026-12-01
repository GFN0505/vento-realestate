import { expect, PROJECT_NAMES, projectFilter, test } from '../support/projects'

// Projects slice 3: Home's Budget variance follows the top bar's project filter (the owner's
// click-through rule); a project with no BoQ gives the panel's empty state.

test('Budget variance narrows to the chosen project and says so when that project has no BoQ', async ({
  signIn,
}) => {
  const page = await signIn('owner')
  const panel = page.getByRole('region', { name: 'Budget variance' })
  await expect(panel).toContainText(PROJECT_NAMES.victoria)

  await projectFilter(page).selectOption({ label: PROJECT_NAMES.parkview })
  await expect(panel).toContainText(PROJECT_NAMES.parkview)
  await expect(panel).not.toContainText(PROJECT_NAMES.victoria)

  await projectFilter(page).selectOption({ label: PROJECT_NAMES.lekki })
  await expect(panel).toContainText("No budgets yet. Add a project's BoQ to see its budget here.")
  await expect(panel).not.toContainText(PROJECT_NAMES.parkview)

  await projectFilter(page).selectOption({ label: 'All projects' })
  await expect(panel).toContainText(PROJECT_NAMES.victoria)
})
