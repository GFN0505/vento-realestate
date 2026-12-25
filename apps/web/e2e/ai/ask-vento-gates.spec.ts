import { expect, type Page, test } from '@playwright/test'
import {
  createCustomRoleFixture,
  createStarterOrgFixture,
  setFeatureOverride,
  setReleaseOverride,
} from '../support/fixtures'
import { signInAs } from '../support/sign-in'

// Ask's two gates in the browser (J-AI-03, plan §8): with `ai.ask` off no door to Ask exists
// anywhere (top bar, ⌘K, phones' More), and switching it on opens them; and the role grid
// offers AI only its View box, named Ask.

test.setTimeout(120_000)

const isPhone = (testInfo: { project: { name: string } }) => testInfo.project.name === 'mobile'

async function expectNoDoor(page: Page, phone: boolean) {
  await expect(page.getByRole('button', { name: 'Ask AI' })).toHaveCount(0)
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  const palette = page.getByRole('dialog', { name: 'Search or run a command' })
  await palette.getByRole('combobox').fill('How much is overdue?')
  await expect(palette.getByRole('option', { name: /^Ask “/ })).toHaveCount(0)
  await expect(palette.getByText('Tab to ask')).toHaveCount(0)
  // Tab must not open a panel either.
  await page.keyboard.press('Tab')
  await expect(page.getByRole('dialog', { name: /^Ask/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  if (phone) {
    await page.getByRole('button', { name: 'More' }).click()
    await expect(page.getByRole('button', { name: /^Ask/ })).toHaveCount(0)
  }
}

test('with ai.ask off nothing offers Ask, even to the owner; switched on it appears', async ({
  browser,
}, testInfo) => {
  const fixture = createStarterOrgFixture()
  const context = await browser.newContext({ ...testInfo.project.use })
  const page = await context.newPage()
  if (isPhone(testInfo)) await page.setViewportSize({ width: 375, height: 812 })
  await signInAs(page, fixture.owner, fixture.password)
  await expectNoDoor(page, isPhone(testInfo))

  setReleaseOverride(fixture.organizationId, 'ai.ask', 'on')
  setFeatureOverride(fixture.organizationId, 'ai.ask', 'on')
  await page.reload()
  if (isPhone(testInfo)) {
    await page.getByRole('button', { name: 'More' }).click()
    await expect(page.getByRole('button', { name: 'Ask AI' })).toBeVisible()
  } else {
    await expect(page.getByRole('button', { name: 'Ask AI' })).toBeVisible()
  }
  await context.close()
})

test('the role grid’s AI row has one box, Ask, and no Create, Edit, Delete, Export or Approve', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the grid is a desktop layout')
  const fixture = createCustomRoleFixture('Site engineer')
  await signInAs(page, fixture.owner, fixture.password)
  await page.goto(`/settings/roles/${fixture.role.id}`)
  await expect(page.getByRole('heading', { name: fixture.role.name, level: 1 })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'AI: Ask' })).toBeVisible()
  await expect(
    page.getByRole('checkbox', { name: /^AI: (View|Create|Edit|Delete|Export|Approve)/ }),
  ).toHaveCount(0)
})
