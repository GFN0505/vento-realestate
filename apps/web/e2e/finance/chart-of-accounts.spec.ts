import { expectAccessible, expectNoSidewaysScroll, phone } from '../support/allocation-click'
import {
  accountOf,
  CHART_PATH,
  classOf,
  commandOptions,
  expect,
  menuOf,
  sheetOf,
  test,
  toastOf,
  undoOn,
  visible,
} from '../support/chart'

// The Chart of accounts (Finance slice 2 plan §7, §9): Aisha opens Finance → Accounting and lands
// on the chart with its one-time ready note; classes, control badges, posting roles and bank
// accounts' own accounts under their parents; Add account with the class and type from the code,
// a taken code refused under the field; rename; switching 6100 Marketing off for Parkview and
// Undo; archive with Undo, then restore from Archived. Who sees what: a Viewer and a member
// limited to a project get no tab and the 403 page; a member limited to one company reads and
// switches there only. 1280 and 375 px, dark mode, axe.

test.setTimeout(180_000)
test.use({ actionTimeout: 15_000 })

test('Aisha sets the chart up: add, a taken code, rename, switch off with Undo, archive and restore', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const aisha = await signIn('finance')
  await aisha.goto('/finance')
  await aisha
    .getByRole('navigation', { name: 'Finance' })
    .getByRole('link', { name: 'Accounting' })
    .click()
  // A computer lands on Journals, a phone on the section list: the chart is one link from either.
  await aisha.getByRole('link', { name: /^Chart of accounts/ }).click()
  await expect(aisha).toHaveURL(/\/finance\/accounting\/chart$/)
  // The first open copies the template: allow it the time a busy test database takes.
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  await expect(aisha.getByRole('status').filter({ hasText: 'Your chart is ready' })).toBeVisible()

  // Classes in order, control and role words, a bank account's own account under its parent.
  for (const name of ['Assets', 'Liabilities', 'Equity', 'Income', 'Costs']) {
    await expect(classOf(aisha, name)).toBeVisible()
  }
  await expect(accountOf(aisha, '1180', isPhone).getByText('Control')).toBeVisible()
  await expect(
    accountOf(aisha, '2220', isPhone).getByText('Used for refunds owed to buyers'),
  ).toBeVisible()
  await expect(
    classOf(aisha, 'Assets')
      .getByText(/^1100-\d{2}$/)
      .first(),
  ).toBeVisible()
  await expect(classOf(aisha, 'Assets').getByText('Bank account').first()).toBeVisible()
  await testInfo.attach('chart', {
    body: await aisha.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })

  // Add account: the first digit picks Costs and a running-cost type.
  await visible(aisha, 'Add account').click()
  const add = sheetOf(aisha, 'Add account')
  await add.getByLabel('Code').fill('6150')
  await expect(add.getByText('6150 is free')).toBeVisible()
  await expect(add.getByLabel('Class')).toHaveValue('expense')
  await expect(add.getByLabel('Type')).toHaveValue('operating_expense')
  await add.getByLabel('Name').fill('Site insurance')
  await add.getByRole('button', { name: 'Add account' }).click()
  await expect(toastOf(aisha, '6150 Site insurance added')).toBeVisible()
  await expect(add).toBeHidden()
  await expect(accountOf(aisha, '6150', isPhone)).toContainText('Site insurance')

  // A taken code: the server's words under Code, focus kept there, the name kept.
  await visible(aisha, 'Add account').click()
  await add.getByLabel('Code').fill('6100')
  await add.getByLabel('Name').fill('Adverts')
  await add.getByLabel('Name').press('Enter')
  await expect(add.getByText('Code 6100 is already used by Marketing.')).toBeVisible()
  await expect(add.getByLabel('Code')).toBeFocused()
  await expect(add.getByLabel('Name')).toHaveValue('Adverts')
  await add.getByRole('button', { name: 'Cancel' }).click()
  await aisha.getByRole('alertdialog').getByRole('button', { name: 'Discard changes' }).click()
  await expect(add).toBeHidden()

  // Rename.
  await (await menuOf(aisha, '6150 Site insurance'))
    .getByRole('menuitem', { name: 'Rename' })
    .click()
  const rename = sheetOf(aisha, 'Rename 6150 Site insurance')
  await rename.getByLabel('Name').fill('Site insurance and bonds')
  await rename.getByRole('button', { name: 'Save name' }).click()
  await expect(toastOf(aisha, '6150 Site insurance and bonds saved')).toBeVisible()

  // Switch 6100 Marketing (no posting role) off for Parkview, then Undo.
  const parkview = fixture.entities.parkview
  await aisha.goto(`${CHART_PATH}?entity=${parkview.id}`)
  const marketing = accountOf(aisha, '6100', isPhone)
  await expect(marketing.getByText('On', { exact: true })).toBeVisible()
  await (await menuOf(aisha, '6100 Marketing'))
    .getByRole('menuitem', { name: `Switch off for ${parkview.name}` })
    .click()
  await expect(toastOf(aisha, `6100 Marketing switched off for ${parkview.name}`)).toBeVisible()
  await expect(marketing.getByText('Off', { exact: true })).toBeVisible()
  await undoOn(aisha, `6100 Marketing switched off for ${parkview.name}`).click()
  await expect(toastOf(aisha, `6100 Marketing switched on for ${parkview.name}`)).toBeVisible()
  await expect(marketing.getByText('On', { exact: true })).toBeVisible()
  // Accounts Vento Real Estate posts to stay on: no switch, no archive.
  const held = await menuOf(aisha, '2200 Buyer money held')
  await expect(held.getByRole('menuitem', { name: /Switch|Archive/ })).toHaveCount(0)
  await aisha.keyboard.press('Escape')

  // Archive with Undo; archive again and restore from Archived.
  await (await menuOf(aisha, '6150 Site insurance and bonds'))
    .getByRole('menuitem', { name: 'Archive' })
    .click()
  await expect(toastOf(aisha, '6150 Site insurance and bonds archived')).toBeVisible()
  await expect(accountOf(aisha, '6150', isPhone)).toHaveCount(0)
  await undoOn(aisha, '6150 Site insurance and bonds archived').click()
  await expect(toastOf(aisha, '6150 Site insurance and bonds restored')).toBeVisible()
  await expect(accountOf(aisha, '6150', isPhone)).toBeVisible()
  await (await menuOf(aisha, '6150 Site insurance and bonds'))
    .getByRole('menuitem', { name: 'Archive' })
    .click()
  await aisha.getByRole('button', { name: /^Archived · 1$/ }).click()
  await expect(aisha).toHaveURL(/show=archived/)
  await (await menuOf(aisha, '6150 Site insurance and bonds'))
    .getByRole('menuitem', { name: 'Restore' })
    .click()
  await expect(toastOf(aisha, '6150 Site insurance and bonds restored')).toBeVisible()
  await expect(aisha.getByText(/^No archived accounts\./)).toBeVisible()
  await expectNoSidewaysScroll(aisha)
})

test('a Viewer and a member limited to a project get no Accounting, by tab, address or ⌘K', async ({
  signIn,
}) => {
  for (const role of ['viewer', 'projectFinance'] as const) {
    const page = await signIn(role)
    await page.goto('/finance/receipts')
    await expect(page.getByRole('navigation', { name: 'Finance' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Accounting' })).toHaveCount(0)
    await page.goto(CHART_PATH)
    await expect(
      page.getByRole('heading', { name: "You don't have access to Accounting" }),
    ).toBeVisible()
    await expect(page.getByText('6100')).toHaveCount(0)
    const options = await commandOptions(page, 'Chart of accounts')
    await expect(options.filter({ hasText: 'Go to Chart of accounts' })).toHaveCount(0)
  }
})

test('Bisi, limited to Victoria Gardens, reads the chart and switches there only', async ({
  signIn,
  fixture,
}, testInfo) => {
  const bisi = await signIn('limitedFinance')
  await bisi.goto(CHART_PATH)
  await expect(bisi.getByRole('heading', { level: 1, name: 'Chart of accounts' })).toBeVisible()
  await expect(
    bisi.getByText('You can switch accounts on or off in your company.', { exact: false }),
  ).toBeVisible()
  await expect(bisi.getByRole('button', { name: 'Add account' })).toHaveCount(0)
  const menu = await menuOf(bisi, '6100 Marketing')
  await expect(menu.getByRole('menuitem', { name: /Rename|Archive/ })).toHaveCount(0)
  await menu
    .getByRole('menuitem', { name: `Switch off for ${fixture.entities.victoria.name}` })
    .click()
  await expect(
    toastOf(bisi, `6100 Marketing switched off for ${fixture.entities.victoria.name}`),
  ).toBeVisible()
  await expect(
    accountOf(bisi, '6100', phone(testInfo)).getByText('Off', { exact: true }),
  ).toBeVisible()
  const options = await commandOptions(bisi, 'chart')
  await expect(options.filter({ hasText: 'Go to Chart of accounts' })).toHaveCount(1)
  await expect(options.filter({ hasText: 'Add account to the chart' })).toHaveCount(0)
})

test('dark mode, the sheet full screen on phones, and axe in both themes', async ({
  signIn,
}, testInfo) => {
  const aisha = await signIn('finance')
  await aisha.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
  await aisha.goto(CHART_PATH)
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  await expect(aisha.locator('html')).toHaveClass(/dark/)
  await testInfo.attach('chart-dark', {
    body: await aisha.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })
  await expectAccessible(aisha)
  await visible(aisha, 'Add account').click()
  const add = sheetOf(aisha, 'Add account')
  await expect(add.getByRole('button', { name: 'Add account' })).toBeVisible()
  if (phone(testInfo)) {
    const box = await add.boundingBox()
    expect(Math.round(box?.width ?? 0)).toBe(375)
  }
  await testInfo.attach('add-account-dark', {
    body: await aisha.screenshot(),
    contentType: 'image/png',
  })
  await expectAccessible(aisha)
})
