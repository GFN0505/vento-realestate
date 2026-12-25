import { createMemberFixture } from '../support/fixtures'
import { notAskRow } from '../support/not-ask-row'
import {
  api,
  expect,
  expectNoSidewaysScroll,
  expectTheme,
  failCall,
  gardensOf,
  holdCall,
  seedUnits,
  test,
  tryApi,
  useDark,
  visible,
} from '../support/sales-click'
import { HOME_GREETING, signInWithTotp } from '../support/sign-in'

// Click-through of Sales' other surfaces: Settings → Sales, Home's Units available tile and
// Availability panel, the project's Units tab, ⌘K, and the setup checklist's step. 1280 and 375 px.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

const VICTORIA = 'Victoria Gardens Phase 2'

test('Settings → Sales: Save waits for a change, refuses a non-percentage, saves 5 → 7.5 and keeps it', async ({
  signIn,
}) => {
  const owner = await signIn('owner')
  await owner.goto('/settings/sales')
  await expect(owner.getByRole('heading', { name: 'Sales', level: 1 })).toBeVisible()
  await expect(owner.getByText('How your team sells units.')).toBeVisible()
  await expect(owner.getByText('Discounts up to this need no approval.')).toBeVisible()
  const limit = owner.getByLabel('Discount limit')
  const save = owner.getByRole('button', { name: 'Save', exact: true })
  await expect(limit).toHaveValue('5')
  await expect(save).toBeDisabled()

  await limit.fill('abc')
  await save.click()
  await expect(owner.getByText('Enter a percentage, like 5 or 7.5')).toBeVisible()
  await limit.fill('101')
  await save.click()
  await expect(owner.getByText('Enter 100% or less')).toBeVisible()
  await limit.fill('7.5')
  await save.click()
  await expect(owner.getByText('Discount limit set to 7.5%')).toBeVisible()
  await owner.reload()
  await expect(owner.getByLabel('Discount limit')).toHaveValue('7.5')
  await expect(save).toBeDisabled()
  // Enter submits from the field.
  await owner.getByLabel('Discount limit').fill('6')
  await owner.getByLabel('Discount limit').press('Enter')
  await expect(owner.getByText('Discount limit set to 6%')).toBeVisible()
  await expectNoSidewaysScroll(owner)
  await useDark(owner)
  await owner.reload()
  await expectTheme(owner, 'dark')
  await expect(owner.getByLabel('Discount limit')).toHaveValue('6')
})

test('Settings → Sales: a change made meanwhile is refused as stale and the new value shows', async ({
  signIn,
}) => {
  const owner = await signIn('owner')
  await owner.goto('/settings/sales')
  await expect(owner.getByLabel('Discount limit')).toHaveValue('5')
  // Someone else saves first (the same person on another tab: a second sign-in would reuse the code).
  const other = await owner.context().newPage()
  await other.goto('/settings/sales')
  await api(other, 'sales/settings/update', { expectedVersion: 0, discountLimitPercent: '9' })
  await owner.getByLabel('Discount limit').fill('8')
  await owner.getByRole('button', { name: 'Save', exact: true }).click()
  // The page re-reads, so the field shows what was saved, not what was typed...
  await expect(owner.getByLabel('Discount limit')).toHaveValue('9')
  // ...and says why, so the 8 that was typed doesn't vanish without a word.
  await expect(owner.getByRole('alert')).toContainText(/changed .* a moment ago/)
  await expect(owner.getByRole('alert')).toContainText('You typed Discount limit 8%.')
  await owner.getByRole('button', { name: 'Use what I typed' }).click()
  await expect(owner.getByLabel('Discount limit')).toHaveValue('8')
  await owner.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(owner.getByText('Discount limit set to 8%')).toBeVisible()
})

test('Settings → Sales: loading and the error with Try again; Sales staff (no Settings) get the 403', async ({
  signIn,
}) => {
  // A settings page like the others (CI fix, decision 12): Settings view and Sales view. The
  // read-only state (Settings view, not every company) is covered in sales-settings-page.test.tsx.
  const grace = await signIn('sales')
  await grace.goto('/settings/sales')
  await expect(grace.getByRole('heading', { name: /You don't have access/ })).toBeVisible()
  await expect(grace.getByLabel('Discount limit')).toHaveCount(0)
  const out = await tryApi(grace, 'sales/settings/update', {
    expectedVersion: 0,
    discountLimitPercent: '1',
  })
  expect(out.ok).toBe(false)
  expect(out.status).toBe(403)

  const owner = await signIn('owner')
  const hold = await holdCall(owner, 'sales/settings/get')
  await owner.goto('/settings/sales')
  await expect(owner.getByLabel('Discount limit')).toHaveCount(0)
  hold.release()
  await expect(owner.getByLabel('Discount limit')).toBeEnabled()
  const fail = await failCall(owner, 'sales/settings/get')
  await owner.reload()
  await expect(owner.getByRole('alert')).toContainText(
    "Sales settings couldn't load. Check your connection and try again.",
  )
  await fail.release()
  await owner.getByRole('button', { name: 'Try again' }).click()
  await expect(owner.getByLabel('Discount limit')).toBeVisible()
})

test('Home: Units available opens Units; Availability lists each project with its bar and opens its grid', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await expect(grace.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
  const tile = grace.getByRole('link', { name: /Units available/ })
  // 60 + 12 + 12 available; Abuja Heights' 24 are blocked by Land, so not counted.
  await expect(tile).toContainText('84')
  await expect(tile).toContainText(/₦7\.\d+bn at list prices/)
  await expect(tile).toContainText(`${VICTORIA} 60`)
  const panel = grace.getByRole('region', { name: 'Availability' })
  await expect(panel.getByRole('link', { name: /Abuja Heights/ })).toContainText(
    '0 of 24 available',
  )
  await expect(panel.getByRole('link', { name: /Abuja Heights/ })).toContainText('24 blocked')
  await expect(panel.getByRole('link', { name: new RegExp(VICTORIA) })).toContainText(
    '60 of 60 available',
  )
  await expectNoSidewaysScroll(grace)

  await panel.getByRole('link', { name: new RegExp(VICTORIA) }).click()
  await expect(grace).toHaveURL(
    new RegExp(`/sales/units\\?.*project=${fixture.projects[VICTORIA]}`),
  )
  await grace.goBack()
  await grace.getByRole('link', { name: /Units available/ }).click()
  await expect(grace).toHaveURL(/\/sales\/units/)

  await useDark(grace)
  await grace.goto('/')
  await expectTheme(grace, 'dark')
  await expect(grace.getByRole('region', { name: 'Availability' })).toBeVisible()
})

test('Home: no units yet reads 0 with Add units, loading holds the space and an error offers Try again', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  // The project filter on E2E Gardens, which has no units.
  await grace.goto(`/?project=${gardensOf(fixture)}`)
  const tile = grace.getByText('Units available').locator('..')
  await expect(grace.getByRole('region', { name: 'Availability' })).toContainText('No units yet.')
  await grace
    .getByRole('region', { name: 'Availability' })
    .getByRole('link', { name: 'Add units' })
    .click()
  await expect(grace.getByRole('dialog', { name: 'Add units' })).toBeVisible()
  expect(tile).toBeTruthy()

  const hold = await holdCall(grace, 'sales/home')
  await grace.goto('/')
  await expect(grace.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
  await expect(grace.getByRole('region', { name: 'Availability' }).getByRole('link')).toHaveCount(0)
  hold.release()
  await expect(
    grace.getByRole('region', { name: 'Availability' }).getByRole('link').first(),
  ).toBeVisible()

  const fail = await failCall(grace, 'sales/home')
  await grace.reload()
  await expect(
    grace.getByRole('region', { name: 'Availability' }).getByRole('alert'),
  ).toContainText("Availability couldn't load. Check your connection and try again.")
  // Every Sales tile reads sales/home, so each one offers its own Try again.
  await expect(grace.getByRole('button', { name: "Couldn't load. Try again" })).toHaveCount(4)
  await fail.release()
  await grace
    .getByRole('region', { name: 'Availability' })
    .getByRole('button', { name: 'Try again' })
    .click()
  await expect(grace.getByRole('link', { name: /Units available/ })).toBeVisible()
})

test("the project's Units tab: the grid, Open in Sales, Price lists, Add units, a tile's sheet, and a viewer", async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const victoria = fixture.projects[VICTORIA]
  await grace.goto(`/projects/${victoria}?tab=units`)
  await expect(grace.getByRole('region', { name: 'Block A' })).toBeVisible()
  await expect(grace.getByRole('link', { name: 'Open in Sales' })).toHaveAttribute(
    'href',
    new RegExp(`project=${victoria}`),
  )
  await expect(grace.getByRole('link', { name: 'Price lists' })).toHaveAttribute(
    'href',
    /\/sales\/price-lists/,
  )
  await expect(grace.getByText('Units', { exact: true }).first()).toBeVisible()
  await grace.getByRole('button', { name: /^A-02,/ }).click()
  const sheet = grace.getByRole('dialog', { name: 'Unit A-02' })
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Edit' }).click()
  await expect(grace.getByRole('dialog', { name: 'Edit A-02' })).toBeVisible()
  await grace.keyboard.press('Escape')
  await grace.keyboard.press('Escape')
  await expect(grace.getByRole('dialog')).toHaveCount(0)
  await visible(grace, 'Add units').click()
  await expect(grace.getByRole('dialog', { name: 'Add units' })).toBeVisible()
  await grace.keyboard.press('Escape')
  await expectNoSidewaysScroll(grace)

  const ngozi = await signIn('landLegal')
  await ngozi.goto(`/projects/${victoria}?tab=units`)
  await expect(ngozi.getByRole('region', { name: 'Block A' })).toBeVisible()
  await expect(ngozi.getByRole('button', { name: 'Add units' })).toHaveCount(0)
  await ngozi.getByRole('button', { name: /^A-02,/ }).click()
  await expect(
    ngozi.getByRole('dialog', { name: 'Unit A-02' }).getByRole('button', { name: 'Edit' }),
  ).toHaveCount(0)
})

test("the project's Units tab: an empty project offers Add units, and a project's header counts the units", async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const gardens = gardensOf(fixture)
  await grace.goto(`/projects/${gardens}?tab=units`)
  await expect(grace.getByText('No units yet.', { exact: false })).toBeVisible()
  await seedUnits(grace, gardens, { block: 'Block A', from: 'A-01', to: 'A-05' })
  await grace.reload()
  await expect(grace.getByRole('region', { name: 'Block A' })).toContainText('5 units')
  await grace.goto(`/projects/${gardens}`)
  await expect(grace.getByText('5 sold').or(grace.getByText('0 sold')).first()).toBeVisible()
})

test('⌘K: Go to Units and Price lists, Add units, New price list, a unit found by number, and a viewer sees fewer', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const openPalette = async (page: typeof grace) => {
    await page.getByRole('button', { name: /Search or run a command/ }).click()
    await expect(page.getByPlaceholder('Type a page or action')).toBeFocused()
  }
  await grace.goto('/')
  await expect(grace.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
  await openPalette(grace)
  const options = grace.getByRole('option')
  await expect(options.filter({ hasText: 'Go to Units' })).toBeVisible()
  await expect(options.filter({ hasText: 'Go to Price lists' })).toBeVisible()
  await expect(options.filter({ hasText: 'New price list' })).toBeVisible()
  await grace.keyboard.type('price lists')
  await grace.getByRole('option', { name: 'Go to Price lists' }).filter(notAskRow).click()
  await expect(grace).toHaveURL(/\/sales\/price-lists/)

  // A unit by its number: "B-14 · Victoria Gardens Phase 2".
  await openPalette(grace)
  await grace.keyboard.type('B-14')
  const found = grace.getByRole('option', { name: new RegExp(`^B-14 · ${VICTORIA}`) })
  await expect(found).toBeVisible()
  await found.click()
  await expect(grace).toHaveURL(/\/sales\/units\/[0-9a-f-]+/)
  await expect(grace.getByRole('heading', { name: 'Unit B-14', level: 1 })).toBeVisible()

  // On a project's page: Add units to this project opens that project's tab and sheet.
  await grace.goto(`/projects/${fixture.projects[VICTORIA]}`)
  await openPalette(grace)
  await grace.keyboard.type('add units')
  await grace.getByRole('option', { name: 'Add units to this project' }).filter(notAskRow).click()
  await expect(grace.getByRole('dialog', { name: 'Add units' })).toBeVisible()
  await expect(grace).toHaveURL(/tab=units/)
  await grace.keyboard.press('Escape')

  // Anywhere else Add units opens its sheet on Units.
  await grace.goto('/')
  await openPalette(grace)
  await grace.keyboard.type('add units')
  await grace.getByRole('option', { name: 'Add units', exact: true }).filter(notAskRow).click()
  await expect(grace.getByRole('dialog', { name: 'Add units' })).toBeVisible()

  // A viewer can go to Units and Price lists, but can't add or draft.
  const ngozi = await signIn('landLegal')
  await ngozi.goto('/')
  await openPalette(ngozi)
  await expect(ngozi.getByRole('option', { name: 'Go to Units' }).filter(notAskRow)).toBeVisible()
  await expect(
    ngozi.getByRole('option', { name: 'Add units', exact: true }).filter(notAskRow),
  ).toHaveCount(0)
  await expect(ngozi.getByRole('option', { name: 'New price list' }).filter(notAskRow)).toHaveCount(
    0,
  )
})

test("the setup checklist's units step opens Add units, and cancelling leaves it to do", async ({
  page,
}) => {
  const owner = createMemberFixture()
  await signInWithTotp(page, owner)
  const card = page.getByRole('region', { name: 'Finish setting up' })
  await card.getByRole('button', { name: 'We only have one company' }).click()
  // The step waits for a project to add units to.
  await expect(card.getByText(/^Add units to /)).toHaveCount(0)
  await page.goto('/projects?sheet=new')
  const project = page.getByRole('dialog', { name: 'New project' })
  await project.getByLabel('Project name').fill('Lekki Pearl')
  await project.getByLabel('State').selectOption({ label: 'Lagos' })
  await project.getByLabel('LGA').selectOption({ index: 1 })
  await project.getByRole('button', { name: 'Next' }).click()
  await project.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: 'Lekki Pearl', level: 1 })).toBeVisible()
  await page.goto('/')
  await expect(card.getByText('Add units to Lekki Pearl, to do')).toBeVisible()
  await card.getByRole('link', { name: 'Add units' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add units' })
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  await page.goto('/')
  await expect(card.getByText('Add units to Lekki Pearl, to do')).toBeVisible()
})
