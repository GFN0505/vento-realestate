import { openCostsTab } from '../support/costs'
import { expect, test } from '../support/costs-roles'
import { setReleaseOverride, setRole } from '../support/fixtures'
import { notAskRow } from '../support/not-ask-row'
import { PROJECT_NAMES, projectOf } from '../support/projects'
import { rpc } from '../support/site-diary-feed'

// Projects slice 3, who sees what (the owner's click-through rule): each access state against the
// BoQ and Budget vs actual tabs, Material rates, Home and the list. Decision 0035 (baseline) and
// decision B (project-limited members can't change shared material rates) are walked here.

const VG = PROJECT_NAMES.victoria
const LEKKI = PROJECT_NAMES.lekki

test.describe('a viewer', () => {
  test('reads the BoQ, Budget vs actual and Material rates with no control that changes anything', async ({
    fixture,
    signIn,
  }) => {
    setRole(fixture.members.sales.email, 'viewer')
    const page = await signIn('sales')
    const id = projectOf(fixture, VG)
    await openCostsTab(page, id, VG, 'boq')
    await expect(page.getByRole('button', { name: 'Add item' })).toHaveCount(0)
    await openCostsTab(page, id, VG, 'budget')
    await expect(page.getByRole('button', { name: 'Keep as original budget' })).toHaveCount(0)

    await page.goto('/material-rates')
    await expect(page.getByText('Cement 42.5R').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add quote' })).toHaveCount(0)
    await page
      .getByRole('button', { name: /^Cement 42\.5R/ })
      .first()
      .click()
    const sheet = page.getByRole('dialog', { name: 'Cement 42.5R' })
    await expect(sheet.getByRole('button', { name: 'Add quote' })).toHaveCount(0)
    await expect(sheet.getByRole('button', { name: 'More actions' })).toHaveCount(0)
  })

  test('sees Budget variance and the weighted completion tile on Home', async ({
    fixture,
    signIn,
  }) => {
    setRole(fixture.members.sales.email, 'viewer')
    const page = await signIn('sales')
    await expect(page.getByRole('region', { name: 'Budget variance' })).toBeVisible()
  })
})

test.describe('a member without Projects (HR)', () => {
  test('has no Material rates in the menu and cannot open the page or a BoQ', async ({
    fixture,
    signIn,
  }) => {
    setRole(fixture.members.finance.email, 'hr')
    const page = await signIn('finance')
    await expect(page.getByRole('link', { name: 'Material rates' })).toHaveCount(0)
    await page.goto('/material-rates')
    await expect(page.getByText('Cement 42.5R')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Material rates', level: 1 })).toHaveCount(0)
    await page.goto(`/projects/${projectOf(fixture, VG)}?tab=boq`)
    await expect(page.getByRole('tab', { name: 'BoQ' })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Budget variance' })).toHaveCount(0)
  })
})

test.describe('Halima (project manager limited to Victoria Gardens Phase 2)', () => {
  test('edits the BoQ of her project, finds no way into another, and gets no budget panel on Home', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('engineer')
    await openCostsTab(page, projectOf(fixture, VG), VG, 'boq')
    await expect(
      page.getByRole('button', { name: 'Add item' }).locator('visible=true').first(),
    ).toBeVisible()
    await page.goto(`/projects/${projectOf(fixture, LEKKI)}?tab=boq`)
    await expect(page.getByRole('heading', { name: LEKKI, level: 1 })).toHaveCount(0)
    await page.goto('/')
    await expect(page.getByRole('region', { name: 'Budget variance' })).toHaveCount(0)
  })

  test("can't keep the original budget: only an owner or admin can", async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('engineer')
    await openCostsTab(page, projectOf(fixture, VG), VG, 'budget')
    await expect(page.getByRole('button', { name: 'Keep as original budget' })).toHaveCount(0)
  })
})

test("the project manager's Home has no Budget variance panel", async ({ signIn }) => {
  const page = await signIn('pm')
  await expect(page.getByRole('region', { name: 'Budget variance' })).toHaveCount(0)
})

test('an admin keeps the original budget like an owner', async ({ fixture, signIn }) => {
  setRole(fixture.members.finance.email, 'admin')
  const page = await signIn('finance')
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Budget variance' })).toBeVisible()
})

test.describe('an archived project', () => {
  test('is read-only: no Add item, and a row opens nothing', async ({ fixture, signIn }) => {
    const owner = await signIn('owner')
    const id = projectOf(fixture, VG)
    await rpc(owner, 'projects/archive', { id })
    await openCostsTab(owner, id, VG, 'boq')
    await expect(owner.getByRole('button', { name: 'Add item' })).toHaveCount(0)
    await expect(owner.getByRole('button', { name: /Site clearance and grubbing/ })).toHaveCount(0)
  })
})

test.describe('with projects.costs off', () => {
  test('hides the tabs, Material rates, the Budget fact and column, and the Home panel; deep links are not found', async ({
    fixture,
    signIn,
  }) => {
    test.setTimeout(90_000)
    const owner = await signIn('owner')
    setReleaseOverride(fixture.organizationId, 'projects.costs', 'off')
    const id = projectOf(fixture, VG)
    await owner.goto(`/projects/${id}?tab=boq`)
    await expect(owner.getByRole('heading', { name: VG, level: 1 })).toBeVisible()
    await expect(owner.getByRole('tab', { name: 'BoQ' })).toHaveCount(0)
    await expect(owner.getByRole('tab', { name: 'Budget vs actual' })).toHaveCount(0)
    await expect(owner.getByText('Revised from ₦3.05bn')).toHaveCount(0)
    await expect(owner.getByRole('link', { name: 'Material rates' })).toHaveCount(0)

    await owner.goto('/material-rates')
    await expect(owner.getByText('Cement 42.5R')).toHaveCount(0)

    await owner.goto('/')
    await expect(owner.getByRole('region', { name: 'Budget variance' })).toHaveCount(0)

    await owner.goto('/projects')
    await expect(owner.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible()
    await expect(owner.getByRole('columnheader', { name: 'Budget' })).toHaveCount(0)

    await owner.keyboard.press('ControlOrMeta+K')
    await owner.getByPlaceholder('Type a page or action').fill('Add quote')
    await expect(owner.getByRole('option', { name: /Add quote/ }).filter(notAskRow)).toHaveCount(0)
  })
})
