import { expect, test } from '../support/costs-roles'
import { PROJECT_NAMES } from '../support/projects'

// Import BoQ for a member limited to one project (decision 0030): Halima imports into Victoria
// Gardens Phase 2 only; any other project's import page is not found to her.

test('Halima can import into her project and no other', async ({ fixture, signIn }) => {
  const page = await signIn('engineer')
  const victoria = fixture.projects[PROJECT_NAMES.victoria]
  const parkview = fixture.projects[PROJECT_NAMES.parkview]
  await page.goto(`/projects/${victoria}?tab=boq`)
  await page.getByRole('link', { name: 'Import BoQ' }).first().click()
  await expect(
    page.getByRole('heading', { name: `Import the BoQ for ${PROJECT_NAMES.victoria}` }),
  ).toBeVisible()

  await page.goto(`/projects/${parkview}/import-boq`)
  await expect(page.getByText(`Import the BoQ for ${PROJECT_NAMES.parkview}`)).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Import BoQ', level: 1 })).toHaveCount(0)
})
