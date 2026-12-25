import { expectNoSidewaysScroll, phone } from '../support/allocation-click'
import {
  addLine,
  BOOKS_PATH,
  command,
  expect,
  lineOf,
  openBooks,
  sheetOf,
  test,
  toastOf,
} from '../support/books'
import { failCall } from '../support/sales-click'

// Click-through of Books settings and Opening balances (owner's rule: every control): the
// Accounting section (card on a computer, list on a phone), Try again with the companies failing
// once, a company's card, VAT on costs and Save, Start opening balances; Add line's Cancel, the
// discard question, Add line twice and Done; ⋯ Edit and Save line, ⋯ Remove and Undo; a worked-out
// line's sheet and Back; Import trial balance's template, Back and Close; Send for approval and
// Cancel request; ⌘K Go to Books settings and Start the books. 1280 and 375 px. (Try again on a
// stopped catch-up is covered by the banner's component test: an e2e company can't be made to
// stop on a record without the database.)

const COMPANY = 'Lekki Pearl Estates Ltd'

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test('Books settings: section, Try again, company card, VAT on costs and Save', async ({
  signIn,
}, testInfo) => {
  const aisha = await signIn('finance')
  const fail = await failCall(aisha, 'accounting/books/list')
  if (phone(testInfo)) {
    await aisha.goto('/finance/accounting')
    await aisha.getByRole('link', { name: /^Books settings/ }).click()
  } else {
    await aisha.goto('/finance/accounting/chart')
    await aisha
      .getByRole('navigation', { name: 'Accounting' })
      .getByRole('link', { name: 'Books settings' })
      .click()
  }
  await expect(aisha).toHaveURL(/\/finance\/accounting\/books/)
  await expect(aisha.getByRole('alert')).toContainText("The companies couldn't load.", {
    timeout: 20_000,
  })
  await fail.release()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  const card = aisha.getByRole('link', { name: new RegExp(`^${COMPANY}`) })
  await expect(card).toContainText('Not started')
  await card.click()
  await expect(aisha).toHaveURL(/entity=/)

  // VAT on costs: Save appears once changed, and goes once saved.
  const save = aisha.getByRole('button', { name: 'Save' })
  await aisha.getByText('Claim back', { exact: true }).click()
  await expect(aisha.getByRole('radio', { name: /Claim back/ })).toBeChecked()
  await save.click()
  await expect(toastOf(aisha, 'Books settings saved')).toBeVisible()
  await expect(save).toHaveCount(0)
  await aisha.reload()
  await expect(aisha.getByRole('radio', { name: /Claim back/ })).toBeChecked()
  await expectNoSidewaysScroll(aisha)

  // ⌘K, from anywhere: Go to Books settings keeps the company; Start the books opens its round.
  await aisha.goto('/finance')
  await command(aisha, 'Go to Books settings')
  await expect(aisha.getByRole('heading', { level: 1, name: 'Books settings' })).toBeVisible()
  await openBooks(aisha, COMPANY)
  await command(aisha, 'Start the books')
  await expect(aisha).toHaveURL(/\/finance\/accounting\/books\/opening\?entity=/)
  await expect(aisha.getByRole('heading', { level: 1, name: /^Opening balances at/ })).toBeVisible()
})

test('Opening balances: lines, ⋯, the worked-out sheet, import steps, send and Cancel request', async ({
  signIn,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const aisha = await signIn('finance')
  await aisha.goto(BOOKS_PATH)
  await expect(aisha.getByRole('link', { name: new RegExp(`^${COMPANY}`) })).toBeVisible({
    timeout: 20_000,
  })
  await openBooks(aisha, COMPANY)
  // The newest month-end, so Tunde's receipt last month is in the worked-out lines.
  await aisha.getByLabel('Books in Vento Real Estate start after').selectOption({ index: 0 })
  await aisha.getByRole('button', { name: 'Start opening balances' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: /^Opening balances at/ })).toBeVisible()

  // Add line: Cancel with nothing typed closes; with something typed it asks first.
  await aisha.getByRole('button', { name: 'Add line' }).first().click()
  const sheet = sheetOf(aisha, 'Add line')
  await expect(aisha).toHaveURL(/sheet=line/)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  await aisha.getByRole('button', { name: 'Add line' }).first().click()
  await sheet.getByLabel('Amount').fill('5000')
  await aisha.keyboard.press('Escape')
  await aisha.getByRole('button', { name: 'Keep editing' }).click()
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await aisha.getByRole('button', { name: 'Discard changes' }).click()
  await expect(sheet).toBeHidden()

  // Nothing picked: the account is asked for under its field.
  await aisha.getByRole('button', { name: 'Add line' }).first().click()
  await sheet.getByRole('button', { name: 'Add line' }).click()
  await expect(sheet.getByText('Pick the account', { exact: true })).toBeVisible()
  await addLine(aisha, { account: '1240 Prepayments', side: 'Debit', amount: '2000000' })
  await addLine(aisha, { account: '2110 Accrued expenses', side: 'Credit', amount: '750000' })
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toBeHidden()
  await expect(lineOf(aisha, '2110', isPhone)).toBeVisible()

  // ⋯ Edit: the sheet is filled in; Save line.
  await aisha.getByRole('button', { name: 'Actions for 2110 Accrued expenses' }).click()
  await aisha.getByRole('menuitem', { name: 'Edit' }).click()
  const edit = sheetOf(aisha, 'Edit 2110 Accrued expenses')
  await expect(edit.getByLabel('Amount')).toHaveValue(/750,?000/)
  await edit.getByLabel('Amount').fill('800000')
  await edit.getByRole('button', { name: 'Save line' }).click()
  await expect(edit).toBeHidden()
  await expect(lineOf(aisha, '2110', isPhone)).toContainText('₦800,000.00')

  // ⋯ Remove, then Undo puts it back.
  await aisha.getByRole('button', { name: 'Actions for 2110 Accrued expenses' }).click()
  await aisha.getByRole('menuitem', { name: 'Remove' }).click()
  await expect(lineOf(aisha, '2110', isPhone)).toHaveCount(0)
  await aisha
    .getByRole('region', { name: /^Notifications/ })
    .getByRole('button', { name: 'Undo' })
    .click()
  await expect(lineOf(aisha, '2110', isPhone)).toBeVisible()

  // A worked-out line opens the sales behind it; Back closes it.
  await aisha.getByRole('button', { name: /^2200 Buyer money held/ }).click()
  const worked = sheetOf(aisha, '2200 Buyer money held')
  await expect(worked.getByText('Tunde Bakare').first()).toBeVisible()
  await aisha.goBack()
  await expect(worked).toBeHidden()

  // Import trial balance: the template downloads; Close leaves the lines as they were.
  await aisha.getByRole('button', { name: 'Import trial balance' }).first().click()
  const tb = sheetOf(aisha, 'Import trial balance')
  const download = aisha.waitForEvent('download')
  await tb.getByRole('button', { name: 'Download template' }).click()
  expect((await download).suggestedFilename()).toBe('trial-balance-template.csv')
  await tb.getByRole('button', { name: 'Close' }).click()
  await expect(tb).toBeHidden()
  await expect(lineOf(aisha, '1240', isPhone)).toBeVisible()

  // Balance, send, then Cancel request: the lines can change again.
  await aisha.getByRole('button', { name: 'Put the difference on opening balance equity' }).click()
  await expect(aisha.getByRole('status').filter({ hasText: /^Balanced$/ })).toBeVisible()
  await aisha.getByRole('button', { name: 'Send for approval' }).click()
  const approval = sheetOf(aisha, /Send for approval/)
  await approval.getByLabel('Why?').fill('From the November trial balance.')
  await approval.getByRole('button', { name: 'Send for approval' }).click()
  await expect(aisha.getByText('Waiting for approval').first()).toBeVisible()
  await aisha.getByRole('button', { name: 'Cancel request' }).click()
  await expect(aisha.getByRole('button', { name: 'Add line' }).first()).toBeVisible()
  await expectNoSidewaysScroll(aisha)
})
