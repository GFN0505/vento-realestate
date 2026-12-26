import { expectNoSidewaysScroll, phone } from '../support/allocation-click'
import {
  accountOf,
  CHART_PATH,
  chartAnswer,
  classOf,
  command,
  expect,
  menuOf,
  sheetOf,
  test,
  toastOf,
  visible,
} from '../support/chart'
import { failCall } from '../support/sales-click'

// Click-through of the Chart of accounts (owner's rule: every control): the Finance tab and
// `/finance/accounting`, Try again with the list failing once, the ready note's Dismiss, the
// search and Clear filters, every class and All classes, every chip, the company line's Show all
// companies; Add account's Use {code}, Class and Type, Cancel and Esc; Rename's Cancel; every ⋯
// item (Rename, Switch on or off per company, Archive, Restore, Managed in Bank accounts); ⌘K's
// Go to Chart of accounts and Add account to the chart. 1280 and 375 px.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test('the page: tab, landing, Try again, Dismiss, search, classes, chips and the company line', async ({
  signIn,
  fixture,
}, testInfo) => {
  const aisha = await signIn('finance')
  const fail = await failCall(aisha, 'accounting/chart/list')
  await aisha.goto('/finance/accounting')
  // Phones get the section list first; computers land on Journals (Finance slice 4) with the
  // section card beside it.
  if (phone(testInfo)) {
    await expect(aisha.getByRole('link', { name: /^Books settings/ })).toBeVisible()
  } else {
    await expect(aisha).toHaveURL(/\/finance\/accounting\/journals/)
  }
  await aisha
    .getByRole('link', { name: /^Chart of accounts/ })
    .first()
    .click()
  await expect(aisha).toHaveURL(/\/finance\/accounting\/chart$/)
  await expect(aisha.getByRole('alert')).toContainText("The chart couldn't load.", {
    timeout: 15_000,
  })
  await fail.release()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })
  // "Your chart is ready" follows whichever read copied the template (Journals' on a computer),
  // and stays until dismissed.
  const ready = aisha.getByRole('status').filter({ hasText: 'Your chart is ready' })
  await ready.getByRole('button', { name: 'Dismiss' }).click()
  await expect(ready).toHaveCount(0)

  // The search: a code range, then nothing, then Clear filters.
  const search = aisha.getByRole('searchbox', { name: 'Search code or name' })
  let answer = chartAnswer(aisha)
  await search.fill('61')
  await answer
  await expect(aisha).toHaveURL(/q=/)
  await expect(classOf(aisha, 'Costs')).toBeVisible()
  await expect(classOf(aisha, 'Assets')).toHaveCount(0)
  await search.fill('zzzz')
  await expect(aisha.getByText('No accounts match these filters')).toBeVisible()
  await aisha.getByRole('button', { name: 'Clear filters' }).click()
  await expect(aisha).not.toHaveURL(/q=/)
  await expect(search).toHaveValue('')

  // Every class, then All classes.
  const cls = aisha.getByRole('combobox', { name: 'Class' })
  for (const [value, heading] of [
    ['asset', 'Assets'],
    ['liability', 'Liabilities'],
    ['equity', 'Equity'],
    ['income', 'Income'],
    ['expense', 'Costs'],
  ] as const) {
    answer = chartAnswer(aisha)
    await cls.selectOption(value)
    await answer
    await expect(aisha).toHaveURL(new RegExp(`class=${value}`))
    await expect(
      aisha.getByRole('region', { name: /^(Assets|Liabilities|Equity|Income|Costs) / }),
    ).toHaveCount(1)
    await expect(classOf(aisha, heading)).toBeVisible()
  }
  await cls.selectOption('')
  await expect(aisha).not.toHaveURL(/class=/)

  // Every chip.
  await aisha.getByRole('button', { name: /^Archived · 0$/ }).click()
  await expect(aisha).toHaveURL(/show=archived/)
  await expect(aisha.getByText(/^No archived accounts\./)).toBeVisible()
  await aisha.getByRole('button', { name: 'All', exact: true }).click()
  await expect(aisha).toHaveURL(/show=all/)
  await expect(classOf(aisha, 'Costs')).toBeVisible()
  await aisha.getByRole('button', { name: /^Active · \d+$/ }).click()
  await expect(aisha).not.toHaveURL(/show=/)

  // One company picked: On and off there, and the way back to all.
  await aisha.goto(`${CHART_PATH}?entity=${fixture.entities.lekki.id}`)
  await expect(aisha.getByText(`On and off in ${fixture.entities.lekki.name}`)).toBeVisible()
  await aisha.getByRole('button', { name: 'Show all companies' }).click()
  await expect(aisha).not.toHaveURL(/entity=/)
  await expect(aisha.getByText('On in all 4', { exact: true }).first()).toBeVisible()
  await expectNoSidewaysScroll(aisha)
})

test('the sheets and every ⋯ item, and ⌘K', async ({ signIn, fixture }, testInfo) => {
  const isPhone = phone(testInfo)
  const aisha = await signIn('finance')
  await aisha.goto(CHART_PATH)
  await expect(classOf(aisha, 'Costs')).toBeVisible({ timeout: 20_000 })

  // Add account: Use the free code, change the class (the type follows), change the type.
  await visible(aisha, 'Add account').click()
  const add = sheetOf(aisha, 'Add account')
  await add.getByLabel('Code').fill('61')
  await add.getByRole('button', { name: /^Use 61\d0$/ }).click()
  await expect(add.getByLabel('Code')).toHaveValue(/^61\d0$/)
  await expect(add.getByLabel('Name')).toBeFocused()
  await add.getByLabel('Class').selectOption('liability')
  await expect(add.getByLabel('Type')).toHaveValue('payable')
  await add.getByLabel('Type').selectOption('accrual')
  await add.getByLabel('Class').selectOption('expense')
  await add.getByLabel('Type').selectOption('operating_expense')
  // Cancel asks (something was typed); Keep editing keeps it all.
  await add.getByRole('button', { name: 'Cancel' }).click()
  const discard = aisha.getByRole('alertdialog')
  await discard.getByRole('button', { name: 'Keep editing' }).click()
  await expect(add.getByLabel('Code')).toHaveValue(/^61\d0$/)
  await add.getByLabel('Name').fill('Security')
  await add.getByRole('button', { name: 'Add account' }).click()
  await expect(toastOf(aisha, /^61\d0 Security added$/)).toBeVisible()
  // Opened and left untouched, Esc closes with no question.
  await visible(aisha, 'Add account').click()
  await aisha.keyboard.press('Escape')
  await expect(add).toBeHidden()

  // ⋯ Rename, then Cancel with nothing changed.
  const security = (await accountOf(aisha, 'Security', isPhone).textContent())?.match(/61\d0/)?.[0]
  if (!security) throw new Error('No code for Security')
  const label = `${security} Security`
  await (await menuOf(aisha, label)).getByRole('menuitem', { name: 'Rename' }).click()
  const rename = sheetOf(aisha, `Rename ${label}`)
  await expect(rename.getByRole('button', { name: 'Save name' })).toBeDisabled()
  await rename.getByRole('button', { name: 'Cancel' }).click()
  await expect(rename).toBeHidden()

  // ⋯ Switch on or off, per company (All companies): off for Ikoyi Crest, then on again.
  const ikoyi = fixture.entities.ikoyi.name
  await (await menuOf(aisha, label)).getByRole('menuitem', { name: 'Switch on or off' }).click()
  // A tick means on: unticking Ikoyi Crest switches it off there.
  const ikoyiBox = aisha.getByRole('menuitemcheckbox', { name: ikoyi })
  await expect(ikoyiBox).toBeChecked()
  await ikoyiBox.click()
  await expect(toastOf(aisha, `${label} switched off for ${ikoyi}`)).toBeVisible()
  await expect(accountOf(aisha, security, isPhone)).toContainText(`Off in ${ikoyi}`)
  await (await menuOf(aisha, label)).getByRole('menuitem', { name: 'Switch on or off' }).click()
  await expect(ikoyiBox).not.toBeChecked()
  await ikoyiBox.click()
  await expect(toastOf(aisha, `${label} switched on for ${ikoyi}`)).toBeVisible()
  await expect(accountOf(aisha, security, isPhone)).toContainText('On in all 4')

  // ⋯ Archive, then Restore from All.
  await (await menuOf(aisha, label)).getByRole('menuitem', { name: 'Archive' }).click()
  await expect(toastOf(aisha, `${label} archived`)).toBeVisible()
  await aisha.getByRole('button', { name: 'All', exact: true }).click()
  await expect(accountOf(aisha, security, isPhone).getByText('Archived')).toBeVisible()
  await (await menuOf(aisha, label)).getByRole('menuitem', { name: 'Restore' }).click()
  await expect(toastOf(aisha, `${label} restored`)).toBeVisible()

  // A bank account's own account: its ledger (Finance slice 4) and the way to Bank accounts.
  const bank = classOf(aisha, 'Assets')
    .getByRole('button', { name: /^Actions for 11[05]0-\d{2} / })
    .first()
  await bank.click()
  const menu = aisha.getByRole('menu')
  await expect(menu.getByRole('menuitem')).toHaveText(['View ledger', 'Managed in Bank accounts'])
  await menu.getByRole('menuitem', { name: 'Managed in Bank accounts' }).click()
  await expect(aisha).toHaveURL(/\/finance\/bank-accounts/)

  // ⌘K: Go to Chart of accounts, then Add account to the chart opens the sheet.
  await command(aisha, 'Go to Chart of accounts')
  await expect(aisha.getByRole('heading', { level: 1, name: 'Chart of accounts' })).toBeVisible()
  await command(aisha, 'Add account to the chart')
  await expect(sheetOf(aisha, 'Add account')).toBeVisible()
  await expect(aisha).toHaveURL(/sheet=add-account/)
  await aisha.goBack()
  await expect(sheetOf(aisha, 'Add account')).toBeHidden()
})
