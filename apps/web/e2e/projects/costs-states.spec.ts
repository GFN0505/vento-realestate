import { openCostsTab } from '../support/costs'
import { expect, test } from '../support/costs-roles'
import { PROJECT_NAMES, projectOf } from '../support/projects'

// Projects slice 3, loading and error states (the owner's click-through rule): each screen shows
// its own words when its data can't load, Try again recovers, and nothing is left blank.

const VG = PROJECT_NAMES.victoria

test('the BoQ says it could not load and Try again brings it back once the API answers', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('owner')
  await page.route('**/rpc/projects/boq/list', (route) => route.abort())
  await page.goto(`/projects/${projectOf(fixture, VG)}?tab=boq`)
  await expect(page.getByRole('alert').filter({ hasText: "The BoQ couldn't load." })).toBeVisible()
  await page.unroute('**/rpc/projects/boq/list')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText(/^At today's rates/)).toBeVisible()
})

test('Budget vs actual says it could not load and Try again brings it back', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('owner')
  await page.route('**/rpc/projects/budget/get', (route) => route.abort())
  await page.goto(`/projects/${projectOf(fixture, VG)}?tab=budget`)
  await expect(
    page.getByRole('alert').filter({ hasText: "Budget vs actual couldn't load." }),
  ).toBeVisible()
  await page.unroute('**/rpc/projects/budget/get')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText(/Revised from ₦3,050,000,000/)).toBeVisible()
})

test('Material rates says it could not load and Try again brings the list back', async ({
  signIn,
}) => {
  const page = await signIn('owner')
  await page.route('**/rpc/projects/materials/list', (route) => route.abort())
  await page.goto('/material-rates')
  await expect(
    page.getByRole('alert').filter({ hasText: "Material rates couldn't load." }),
  ).toBeVisible()
  await page.unroute('**/rpc/projects/materials/list')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Cement 42.5R').first()).toBeVisible()
})

test('a BoQ opened while the API is slow shows a loading state, never a blank tab', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('owner')
  await openCostsTab(page, projectOf(fixture, VG), VG, 'budget')
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/rpc/projects/boq/list', async (route) => {
    await gate
    await route.continue()
  })
  await page.getByRole('tab', { name: 'BoQ' }).click()
  await expect(page.getByRole('region', { name: 'BoQ' })).toHaveCount(0)
  await expect(
    page.locator('[aria-hidden="true"].animate-pulse, [data-slot="skeleton"]').first(),
  ).toBeVisible()
  release()
  await expect(page.getByText(/^At today's rates/)).toBeVisible()
})
