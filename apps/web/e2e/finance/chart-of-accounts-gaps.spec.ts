import { expectNoSidewaysScroll, phone } from '../support/allocation-click'
import {
  accountOf,
  CHART_PATH,
  chartAnswer,
  chartRows,
  classOf,
  command,
  commandOptions,
  expect,
  menuOf,
  rowOf,
  rpc,
  sheetOf,
  test,
  toastOf,
  undoOn,
  visible,
} from '../support/chart'
import { failCall, holdCall } from '../support/sales-click'

// Chart of accounts, the gaps the first two specs leave (Finance slice 2 plan §7): every refusal
// shown in the sheet or a toast, failing and offline saves, Undo on restore, the address (typed,
// reloaded, invalid, Back and Forward), loading and error, keyboard-only use of ⋯ and the sheets,
// who sees which control, and ⌘K's words. 1280 and 375 px.

test.setTimeout(180_000)
test.use({ actionTimeout: 15_000 })

const CLASS_CARD = /^(Assets|Liabilities|Equity|Income|Costs) /
const GENERIC = 'Something went wrong on our side. Try again in a moment.'
const OFFLINE = "You're offline, so this wasn't saved. What you typed is still here."

async function newAccount(page: Parameters<typeof rpc>[0], code: string, name: string) {
  const made = await rpc(page, 'accounting/chart/create', {
    code,
    name,
    class: 'expense',
    subtype: 'operating_expense',
  })
  expect(made.status).toBe(200)
}

test('a rename someone else got to first says so above the button and keeps what was typed', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  const rows = await chartRows(aisha)
  const marketing = rowOf(rows, '6100')
  await aisha.goto(CHART_PATH)
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  await (await menuOf(aisha, '6100 Marketing')).getByRole('menuitem', { name: 'Rename' }).click()
  const rename = sheetOf(aisha, 'Rename 6100 Marketing')
  await rename.getByLabel('Name').fill('Advertising')
  // Another person renames it meanwhile.
  const other = await rpc(aisha, 'accounting/chart/rename', {
    id: marketing.id,
    name: 'Promotions',
    version: marketing.version,
  })
  expect(other.status).toBe(200)
  await rename.getByRole('button', { name: 'Save name' }).click()
  await expect(
    rename.getByText('Someone changed this account. Check it and try again.'),
  ).toBeVisible()
  await expect(rename.getByLabel('Name')).toHaveValue('Advertising')
  await expect(rename).toBeVisible()
})

test('a code in the wrong class keeps focus on Code with the server’s words, and empty fields say what is missing', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await aisha.goto(CHART_PATH)
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  await visible(aisha, 'Add account').click()
  const add = sheetOf(aisha, 'Add account')
  // Nothing typed: both fields say so, and the first one is focused.
  await add.getByRole('button', { name: 'Add account' }).click()
  await expect(add.getByText('Enter a 4-digit code, like 6150')).toBeVisible()
  await expect(add.getByText('Enter the account name')).toBeVisible()
  await expect(add.getByLabel('Code')).toBeFocused()
  // Three digits, a one-letter name.
  await add.getByLabel('Code').fill('615')
  await add.getByLabel('Name').fill('A')
  await add.getByRole('button', { name: 'Add account' }).click()
  await expect(add.getByText('Enter a 4-digit code, like 6150')).toBeVisible()
  await expect(add.getByText('Enter the account name')).toBeVisible()
  // A code starting 9 is no class at all.
  await add.getByLabel('Code').fill('9150')
  await add.getByLabel('Name').fill('Odd one')
  await add.getByRole('button', { name: 'Add account' }).click()
  await expect(add.getByText('Codes start with 1 to 8')).toBeVisible()
  // 6150 for an asset: the server says which class 6 is.
  await add.getByLabel('Code').fill('6150')
  await add.getByLabel('Class').selectOption('asset')
  await add.getByLabel('Type').selectOption('cash')
  await add.getByRole('button', { name: 'Add account' }).click()
  await expect(
    add.getByText('Codes starting 6 are costs. Pick Costs or another code.'),
  ).toBeVisible()
  await expect(add.getByLabel('Code')).toBeFocused()
  await expect(add.getByLabel('Name')).toHaveValue('Odd one')
  // A name made only of spaces is no name.
  await add.getByLabel('Class').selectOption('expense')
  await add.getByLabel('Name').fill('    ')
  await add.getByRole('button', { name: 'Add account' }).click()
  await expect(add.getByText('Enter the account name')).toBeVisible()
})

test('a failing save keeps the sheet and what was typed, and works again once the server does', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await aisha.goto(CHART_PATH)
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  const fail = await failCall(aisha, 'accounting/chart/create')
  await visible(aisha, 'Add account').click()
  const add = sheetOf(aisha, 'Add account')
  await add.getByLabel('Code').fill('6170')
  await add.getByLabel('Name').fill('Permits')
  await add.getByRole('button', { name: 'Add account' }).click()
  await expect(add.getByText(GENERIC)).toBeVisible()
  await expect(add.getByLabel('Name')).toHaveValue('Permits')
  await expect(add.getByRole('button', { name: 'Add account' })).toBeEnabled()
  await fail.release()
  await add.getByRole('button', { name: 'Add account' }).click()
  await expect(toastOf(aisha, '6170 Permits added')).toBeVisible()
  await expect(add).toBeHidden()
})

test('failing archive, restore and switch say so, put the row back and free the ⋯', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const aisha = await signIn('finance')
  await newAccount(aisha, '6171', 'Scratch')
  await aisha.goto(`${CHART_PATH}?entity=${fixture.entities.parkview.id}`)
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  const row = accountOf(aisha, '6171', isPhone)

  const failSwitch = await failCall(aisha, 'accounting/chart/switch')
  await (await menuOf(aisha, '6171 Scratch'))
    .getByRole('menuitem', { name: /^Switch off for/ })
    .click()
  await expect(toastOf(aisha, GENERIC)).toBeVisible()
  await expect(row.getByText('On', { exact: true })).toBeVisible()
  await failSwitch.release()

  const failArchive = await failCall(aisha, 'accounting/chart/archive')
  await (await menuOf(aisha, '6171 Scratch')).getByRole('menuitem', { name: 'Archive' }).click()
  await expect(toastOf(aisha, GENERIC).first()).toBeVisible()
  await expect(row).toBeVisible()
  await expect(aisha.getByRole('button', { name: 'Actions for 6171 Scratch' })).toBeEnabled()
  await failArchive.release()

  // Archive for real, then a failing restore leaves it in Archived.
  await (await menuOf(aisha, '6171 Scratch')).getByRole('menuitem', { name: 'Archive' }).click()
  await expect(toastOf(aisha, '6171 Scratch archived')).toBeVisible()
  await aisha.getByRole('button', { name: /^Archived · \d+$/ }).click()
  const failRestore = await failCall(aisha, 'accounting/chart/restore')
  await (await menuOf(aisha, '6171 Scratch')).getByRole('menuitem', { name: 'Restore' }).click()
  await expect(toastOf(aisha, GENERIC).first()).toBeVisible()
  await expect(row).toBeVisible()
  await failRestore.release()
})

test('with no connection a change is refused with the offline words, and Add account cannot be sent', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await newAccount(aisha, '6172', 'Scratch')
  await aisha.goto(CHART_PATH)
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  await aisha.context().setOffline(true)
  await (await menuOf(aisha, '6172 Scratch')).getByRole('menuitem', { name: 'Archive' }).click()
  await expect(toastOf(aisha, OFFLINE)).toBeVisible()
  await visible(aisha, 'Add account').click()
  await expect(
    sheetOf(aisha, 'Add account').getByRole('button', { name: 'Add account' }),
  ).toBeDisabled()
  await aisha.context().setOffline(false)
  await expect(
    sheetOf(aisha, 'Add account').getByRole('button', { name: 'Add account' }),
  ).toBeEnabled()
})

test('Undo of a restore archives again, and Undo cannot be undone', async ({
  signIn,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const aisha = await signIn('finance')
  await newAccount(aisha, '6173', 'Scratch')
  await aisha.goto(`${CHART_PATH}?show=all`)
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  await (await menuOf(aisha, '6173 Scratch')).getByRole('menuitem', { name: 'Archive' }).click()
  await expect(accountOf(aisha, '6173', isPhone).getByText('Archived')).toBeVisible()
  await (await menuOf(aisha, '6173 Scratch')).getByRole('menuitem', { name: 'Restore' }).click()
  await expect(toastOf(aisha, '6173 Scratch restored')).toBeVisible()
  await undoOn(aisha, '6173 Scratch restored').click()
  await expect(toastOf(aisha, '6173 Scratch archived').last()).toBeVisible()
  await expect(accountOf(aisha, '6173', isPhone).getByText('Archived')).toBeVisible()
  // The Undo's own toast has no Undo.
  await expect(undoOn(aisha, '6173 Scratch archived')).toHaveCount(1)
  expect((await chartRows(aisha)).find((r) => r.code === '6173')?.archived).toBe(true)
})

test('switching on after off, with Undo, round-trips for the one company', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const aisha = await signIn('finance')
  const parkview = fixture.entities.parkview
  await newAccount(aisha, '6174', 'Scratch')
  await aisha.goto(`${CHART_PATH}?entity=${parkview.id}`)
  const row = accountOf(aisha, '6174', isPhone)
  await expect(row).toBeVisible({ timeout: 20_000 })
  await (await menuOf(aisha, '6174 Scratch')).getByRole('menuitem', { name: /^Switch off/ }).click()
  await expect(row.getByText('Off', { exact: true })).toBeVisible()
  await (await menuOf(aisha, '6174 Scratch'))
    .getByRole('menuitem', { name: `Switch on for ${parkview.name}` })
    .click()
  await expect(toastOf(aisha, `6174 Scratch switched on for ${parkview.name}`)).toBeVisible()
  await undoOn(aisha, `6174 Scratch switched on for ${parkview.name}`).click()
  await expect(row.getByText('Off', { exact: true })).toBeVisible()
  // The Undo's save lands just after the row shows Off.
  await expect
    .poll(async () => rowOf(await chartRows(aisha, parkview.id), '6174').off)
    .toEqual([parkview.id])
})

test('the address carries search, class and chip, survives a reload and ignores what is invalid', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await chartRows(aisha)
  await aisha.goto(`${CHART_PATH}?q=61&class=expense&show=all`)
  const search = aisha.getByRole('searchbox', { name: 'Search code or name' })
  await expect(search).toHaveValue('61', { timeout: 20_000 })
  await expect(aisha.getByRole('combobox', { name: 'Class' })).toHaveValue('expense')
  await expect(aisha.getByRole('button', { name: 'All', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await aisha.reload()
  await expect(search).toHaveValue('61')
  await expect(classOf(aisha, 'Costs')).toBeVisible()

  // Nonsense in the address is dropped, not shown as a broken page.
  await aisha.goto(`${CHART_PATH}?class=bogus&show=nope&page=-3&sheet=nothing&account=zzz`)
  await expect(classOf(aisha, 'Assets')).toBeVisible({ timeout: 20_000 })
  await expect(aisha.getByRole('combobox', { name: 'Class' })).toHaveValue('')
  await expect(aisha.getByRole('button', { name: /^Active · \d+$/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  // A page past the end goes back to the first.
  await aisha.goto(`${CHART_PATH}?page=9`)
  await expect(classOf(aisha, 'Assets')).toBeVisible({ timeout: 20_000 })
  await expect(aisha).not.toHaveURL(/page=/)
  // A typed code in the address is a search.
  await aisha.goto(`${CHART_PATH}?q=6100`)
  await expect(
    accountOf(aisha, '6100', false).or(aisha.getByRole('listitem').filter({ hasText: '6100' })),
  ).toBeVisible()
  await expect(classOf(aisha, 'Assets')).toHaveCount(0)
})

test('search is case-blind, finds a name, treats % and quotes as plain text and keeps the answer in the address', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await aisha.goto(CHART_PATH)
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  const search = aisha.getByRole('searchbox', { name: 'Search code or name' })
  let answer = chartAnswer(aisha)
  await search.fill('MARKETING')
  await answer
  await expect(aisha.getByRole('region', { name: CLASS_CARD })).toHaveCount(1)
  await expect(classOf(aisha, 'Costs')).toContainText('Marketing')
  for (const hostile of ['%', '_', "'; drop table ledger_accounts; --", '\\']) {
    answer = chartAnswer(aisha)
    await search.fill(hostile)
    await answer
    await expect(aisha.getByText('No accounts match these filters'), `q=${hostile}`).toBeVisible()
  }
  await search.fill('')
  await expect(classOf(aisha, 'Assets')).toBeVisible()
  await expect(aisha).not.toHaveURL(/q=/)
})

test('Back closes the Rename sheet, Forward opens it again, and a link to an account that cannot be renamed opens nothing', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  const rows = await chartRows(aisha)
  const marketing = rowOf(rows, '6100')
  await newAccount(aisha, '6175', 'Scratch')
  const scratch = rowOf(await chartRows(aisha), '6175')
  await aisha.goto(CHART_PATH)
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  await (await menuOf(aisha, '6100 Marketing')).getByRole('menuitem', { name: 'Rename' }).click()
  await expect(sheetOf(aisha, 'Rename 6100 Marketing')).toBeVisible()
  await expect(aisha).toHaveURL(new RegExp(`sheet=rename&account=${marketing.id}`))
  await aisha.goBack()
  await expect(sheetOf(aisha, 'Rename 6100 Marketing')).toBeHidden()
  await aisha.goForward()
  await expect(sheetOf(aisha, 'Rename 6100 Marketing')).toBeVisible()
  await aisha.reload()
  await expect(sheetOf(aisha, 'Rename 6100 Marketing')).toBeVisible()
  // An archived account, a bank account's own and a stranger's id open no sheet.
  const bank = rows.find((r) => r.bankAccount)
  await rpc(aisha, 'accounting/chart/archive', { id: scratch.id, version: scratch.version })
  for (const id of [scratch.id, bank?.id, '019b0000-0000-7000-8000-000000000000']) {
    await aisha.goto(`${CHART_PATH}?show=all&sheet=rename&account=${id}`)
    await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
    await expect(aisha.getByRole('dialog')).toHaveCount(0)
  }
})

test('the list loading shows the skeleton and a failed list shows Try again for a new search', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await chartRows(aisha)
  const hold = await holdCall(aisha, 'accounting/chart/list')
  await aisha.goto(CHART_PATH)
  await expect(aisha.getByRole('searchbox', { name: 'Search code or name' })).toBeVisible()
  await expect(aisha.getByRole('region', { name: CLASS_CARD })).toHaveCount(0)
  await hold.release()
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  const fail = await failCall(aisha, 'accounting/chart/list')
  await aisha.getByRole('searchbox', { name: 'Search code or name' }).fill('market')
  await expect(aisha.getByRole('alert')).toContainText("The chart couldn't load.", {
    timeout: 15_000,
  })
  await fail.release()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  await expect(classOf(aisha, 'Costs')).toContainText('Marketing')
  await expectNoSidewaysScroll(aisha)
})

test('the ⋯ and both sheets work from the keyboard alone', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const aisha = await signIn('finance')
  await newAccount(aisha, '6176', 'Scratch')
  await aisha.goto(CHART_PATH)
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  const trigger = aisha.getByRole('button', { name: 'Actions for 6176 Scratch' })
  // Enter opens the menu on View ledger (Finance slice 4); ↓ then Enter on Rename opens the sheet
  // with Name focused.
  await trigger.focus()
  await aisha.keyboard.press('Enter')
  await expect(aisha.getByRole('menu')).toBeVisible()
  await aisha.keyboard.press('ArrowDown')
  await expect(aisha.getByRole('menuitem', { name: 'Rename' })).toBeFocused()
  await aisha.keyboard.press('Enter')
  const rename = sheetOf(aisha, 'Rename 6176 Scratch')
  // Touch screens keep the field unfocused so the keyboard doesn't cover the sheet (the title
  // takes focus); the test focuses the field itself.
  if (!isPhone) await expect(rename.getByLabel('Name')).toBeFocused()
  if (isPhone) await rename.getByLabel('Name').focus()
  await aisha.keyboard.press('End')
  await aisha.keyboard.type(' two')
  await aisha.keyboard.press('Enter')
  await expect(toastOf(aisha, '6176 Scratch two saved')).toBeVisible()
  await expect(rename).toBeHidden()
  // The submenu opens with the arrow, an item switches the company off.
  const again = aisha.getByRole('button', { name: 'Actions for 6176 Scratch two' })
  await again.focus()
  await aisha.keyboard.press('Enter')
  await expect(aisha.getByRole('menuitem', { name: 'View ledger' })).toBeFocused()
  await aisha.keyboard.press('ArrowDown')
  await expect(aisha.getByRole('menuitem', { name: 'Rename' })).toBeFocused()
  await aisha.keyboard.press('ArrowDown')
  await expect(aisha.getByRole('menuitem', { name: 'Switch on or off' })).toBeFocused()
  await aisha.keyboard.press('ArrowRight')
  // The first company has the focus: ticked (on); Enter switches it off.
  await expect(
    aisha.getByRole('menuitemcheckbox', { name: fixture.entities.victoria.name }),
  ).toBeChecked()
  await aisha.keyboard.press('Enter')
  await expect(toastOf(aisha, /^6176 Scratch two switched off for /)).toBeVisible()
  // Esc closes a menu and gives the focus back.
  await again.focus()
  await aisha.keyboard.press('Enter')
  await aisha.keyboard.press('Escape')
  await expect(aisha.getByRole('menu')).toHaveCount(0)
  await expect(again).toBeFocused()
  // Add account: type, Tab through, Enter submits; Esc on a typed sheet asks, Esc again keeps it.
  await visible(aisha, 'Add account').click()
  const add = sheetOf(aisha, 'Add account')
  if (isPhone) await add.getByLabel('Code').focus()
  else await expect(add.getByLabel('Code')).toBeFocused()
  await aisha.keyboard.type('6177')
  await aisha.keyboard.press('Tab')
  await aisha.keyboard.type('Keyboard only')
  await aisha.keyboard.press('Escape')
  const discard = aisha.getByRole('alertdialog')
  await expect(discard).toBeVisible()
  await aisha.keyboard.press('Escape')
  await expect(discard).toBeHidden()
  await expect(add.getByLabel('Name')).toHaveValue('Keyboard only')
  await add.getByLabel('Name').press('Enter')
  await expect(toastOf(aisha, '6177 Keyboard only added')).toBeVisible()
})

test('Bisi’s link to Add account or Rename opens no sheet, and a phone sees one Add account button', async ({
  signIn,
}, testInfo) => {
  const aisha = await signIn('finance')
  const marketing = rowOf(await chartRows(aisha), '6100')
  const bisi = await signIn('limitedFinance')
  for (const query of ['sheet=add-account', `sheet=rename&account=${marketing.id}`]) {
    await bisi.goto(`${CHART_PATH}?${query}`)
    await expect(bisi.getByRole('heading', { level: 1, name: 'Chart of accounts' })).toBeVisible()
    await expect(classOf(bisi, 'Costs')).toBeVisible({ timeout: 20_000 })
    await expect(bisi.getByRole('dialog')).toHaveCount(0)
  }
  await expect(bisi.getByRole('button', { name: 'Add account' })).toHaveCount(0)
  await expectNoSidewaysScroll(bisi)
  await aisha.goto(CHART_PATH)
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  const buttons = aisha.getByRole('button', { name: 'Add account' }).locator('visible=true')
  await expect(buttons).toHaveCount(1)
  if (phone(testInfo)) {
    const box = await buttons.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  }
})

test('Bisi sees only her company on the page, and Switch needs no submenu', async ({
  signIn,
  fixture,
}) => {
  const bisi = await signIn('limitedFinance')
  await bisi.goto(CHART_PATH)
  await expect(classOf(bisi, 'Costs')).toBeVisible({ timeout: 20_000 })
  const menu = await menuOf(bisi, '6100 Marketing')
  // View ledger (Finance slice 4) and the one switch.
  await expect(menu.getByRole('menuitem')).toHaveCount(2)
  await expect(menu.getByRole('menuitem', { name: 'View ledger' })).toBeVisible()
  await expect(
    menu.getByRole('menuitem', { name: `Switch off for ${fixture.entities.victoria.name}` }),
  ).toBeVisible()
  await bisi.keyboard.press('Escape')
  // An account Vento posts to, and a bank account's own, give her no switch: only View ledger.
  const held = await menuOf(bisi, '2200 Buyer money held')
  await expect(held.getByRole('menuitem')).toHaveText(['View ledger'])
  await bisi.keyboard.press('Escape')
  for (const other of Object.values(fixture.entities)) {
    if (other.id !== fixture.entities.victoria.id) {
      await expect(bisi.getByText(other.name)).toHaveCount(0)
    }
  }
})

test('⌘K finds the chart by what people call it, and Add account to the chart works from another page', async ({
  signIn,
}, testInfo) => {
  const aisha = await signIn('finance')
  await aisha.goto('/finance/receipts')
  for (const [word, label] of [
    ['ledger', 'Go to Chart of accounts'],
    ['accounting', 'Add account to the chart'],
    ['gl', 'Go to Chart of accounts'],
  ] as const) {
    const options = await commandOptions(aisha, word)
    await expect(options.filter({ hasText: label }).first(), word).toBeVisible()
    await aisha.keyboard.press('Escape')
  }
  await command(aisha, 'Add account to the chart')
  await expect(aisha).toHaveURL(/\/finance\/accounting\/chart\?.*sheet=add-account/)
  await expect(sheetOf(aisha, 'Add account')).toBeVisible()
  // On a phone the title takes focus (no keyboard over the sheet); on a computer the Code field.
  if (!phone(testInfo)) await expect(sheetOf(aisha, 'Add account').getByLabel('Code')).toBeFocused()
})

test('with one company picked ⌘K keeps it, and the chart says whose On and Off it shows', async ({
  signIn,
  fixture,
}) => {
  const aisha = await signIn('finance')
  await aisha.goto(`/finance/receipts?entity=${fixture.entities.lekki.id}`)
  await command(aisha, 'Go to Chart of accounts')
  await expect(aisha).toHaveURL(new RegExp(`entity=${fixture.entities.lekki.id}`))
  await expect(aisha.getByText(`On and off in ${fixture.entities.lekki.name}`)).toBeVisible()
})
