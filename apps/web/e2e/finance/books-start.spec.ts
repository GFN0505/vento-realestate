import { expectAccessible, expectNoSidewaysScroll, phone } from '../support/allocation-click'
import {
  addLine,
  approveOpenings,
  BOOKS_PATH,
  expect,
  importTrialBalance,
  lineOf,
  openBooks,
  sheetOf,
  test,
  toastOf,
  trialBalanceCsv,
} from '../support/books'
import { openSubscription, recordSheetOf } from '../support/receipts'

// J-FIN-10 (Finance slice 3 plan §9): Aisha (Finance) opens Books settings for Lekki Pearl
// Estates Ltd: the start is pre-filled from the first receipt (Tunde's, last month) with its
// reason, and she moves it to last month's end so that receipt is in the opening balances. She
// imports the old trial balance (the file's own 2200 row is left out with its figure), puts the difference on
// opening balance equity and sends. A receipt dated on the start is refused with the words under
// the date and what she typed kept. The owner approves; the books start, the catch-up runs and
// goes, and the opening entry's number shows. Then Adjust opening balances with a ₦2,000,000
// pair. 1280 and 375 px, dark mode, axe.

const COMPANY = 'Lekki Pearl Estates Ltd'
const PROJECT = 'Lekki Pearl'

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test('Aisha starts the books, the owner approves, and an adjustment follows', async ({
  signIn,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const aisha = await signIn('finance')
  // The first open sets the chart up: allow it the time a busy test database takes.
  await aisha.goto(BOOKS_PATH)
  await expect(aisha.getByRole('link', { name: new RegExp(`^${COMPANY}`) })).toBeVisible({
    timeout: 20_000,
  })
  await aisha.getByRole('link', { name: new RegExp(`^${COMPANY}`) }).click()
  const start = aisha.getByLabel('Books in Vento Real Estate start after')
  await expect(start).toBeVisible({ timeout: 20_000 })
  await expect(aisha.getByText(/^Pre-filled: the month before the first receipt/)).toBeVisible()
  const prefilled = (await start.locator('option:checked').textContent())?.trim() ?? ''
  expect(prefilled).toMatch(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/)
  await expect(aisha.getByRole('radio', { name: /Add to the cost/ })).toBeChecked()
  // The newest month-end is the first choice: Tunde's receipt last month is then before it.
  await start.selectOption({ index: 0 })
  const startText = (await start.locator('option:checked').textContent())?.trim() ?? ''
  expect(startText).not.toBe(prefilled)
  await aisha.getByRole('button', { name: 'Save' }).click()
  await expect(toastOf(aisha, 'Books settings saved')).toBeVisible()

  // Opening balances: the worked-out lines are there before anything is typed.
  await aisha.getByRole('button', { name: 'Start opening balances' }).click()
  await expect(aisha).toHaveURL(/\/finance\/accounting\/books\/opening\?entity=/)
  await expect(
    aisha.getByRole('heading', { level: 1, name: `Opening balances at ${startText}` }),
  ).toBeVisible()
  const worked = aisha.getByRole('region', { name: /^Worked out by Vento Real Estate/ })
  await expect(
    worked.getByRole('button', {
      name: /^2200 Buyer money held · worked out from 1 sale Credit ₦/,
    }),
  ).toBeVisible()

  // The trial balance: three lines in, the file's own 2200 row and the totals line left out.
  const sheet = await importTrialBalance(aisha, trialBalanceCsv(PROJECT))
  await expect(toastOf(aisha, '3 lines imported · 2 rows left out')).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(lineOf(aisha, '1420', isPhone)).toContainText(PROJECT)
  await expect(worked.getByText(/Your old books: ₦1,000\.00/)).toBeVisible()

  // Not balanced: Send for approval is off and says why; the difference goes to equity.
  const send = aisha.getByRole('button', { name: 'Send for approval' })
  // A phone's foot shows only the next step: the difference first, Send once balanced.
  if (isPhone) await expect(send).toHaveCount(0)
  else await expect(send).toBeDisabled()
  await expect(aisha.getByText(/^(Debits and credits differ|Differs) by ₦/).first()).toBeVisible()
  await aisha.getByRole('button', { name: 'Put the difference on opening balance equity' }).click()
  await expect(lineOf(aisha, '3200', isPhone)).toBeVisible()
  await expect(aisha.getByRole('status').filter({ hasText: /^Balanced$/ })).toBeVisible()
  await testInfo.attach('opening-balanced', {
    body: await aisha.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })
  await expectAccessible(aisha)
  await expectNoSidewaysScroll(aisha)

  await send.click()
  const approval = sheetOf(aisha, /Send for approval/)
  await approval.getByLabel('Why?').fill('Closing balances from the audited November accounts.')
  await approval.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(aisha, /for approval/)).toBeVisible()
  await expect(aisha.getByText('Waiting for approval').first()).toBeVisible()
  await expect(aisha.getByRole('button', { name: 'Add line' })).toHaveCount(0)

  // From now on, nothing dated on or before the start: said under the date, the amount kept.
  await openSubscription(aisha, 'Tunde Bakare')
  await aisha.getByRole('button', { name: 'Record receipt' }).click()
  const record = recordSheetOf(aisha)
  await record.getByLabel('Amount').fill('500000')
  await record.getByLabel('Received on').fill(await isoOf(aisha, startText))
  await record.getByLabel('Reference').fill('FT26334TBK09')
  await record.getByRole('button', { name: /^Record ₦500,000\.00 receipt$/ }).click()
  await expect(record.getByText(new RegExp(`Books for ${COMPANY}.* start on`))).toBeVisible()
  await expect(record.getByLabel('Amount')).toHaveValue(/500,?000/)
  await record.getByRole('button', { name: 'Cancel' }).click()
  await aisha.getByRole('button', { name: 'Discard' }).click()

  // The owner approves; the books start.
  const owner = await signIn('owner')
  await approveOpenings(owner, COMPANY)
  await expect(toastOf(owner, new RegExp(`^Books started for ${COMPANY}`)).first()).toBeVisible()

  await openBooks(aisha, COMPANY)
  await expect(aisha.getByText(/^Posted as JE-\d{4} on .*, approved by /)).toBeVisible()
  await expect(aisha.getByText('Fixed because the books have started.').first()).toBeVisible()

  // Finance slice 4: the entry is one click away, balanced, and Journals lists it.
  const posted = await aisha.getByText(/^Posted as JE-\d{4} on/).textContent()
  const number = posted?.match(/JE-\d{4}/)?.[0] ?? 'JE-?'
  await aisha.getByRole('link', { name: `View entry ${number}` }).click()
  await expect(
    aisha.getByRole('heading', { level: 1, name: new RegExp(`^${number} · `) }),
  ).toBeVisible()
  await expect(aisha.getByText('Balanced', { exact: true })).toBeVisible()
  await expect(aisha.getByText(/^Approved by /)).toBeVisible()
  await expectAccessible(aisha)
  await expectNoSidewaysScroll(aisha)
  await aisha.getByRole('link', { name: 'Journals', exact: true }).first().click()
  await expect(aisha.getByText(`${COMPANY} · Numbered in the order posted`)).toBeVisible()
  await expect(aisha.getByRole('link', { name: new RegExp(number) }).first()).toBeVisible()
  await expectAccessible(aisha)
  await expectNoSidewaysScroll(aisha)
  await testInfo.attach('journals', {
    body: await aisha.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })

  // Finance slice 4 (J-FIN-10 done when): the trial balance opens on the books' first day with
  // the old books' balances, and debits equal credits.
  const entity = new URL(aisha.url()).searchParams.get('entity') ?? ''
  await aisha.goto(`/finance/accounting/trial-balance?entity=${entity}`)
  await expect(aisha.getByText(`${COMPANY} · as at`, { exact: false })).toBeVisible()
  await expect(aisha.getByText(/^Opening at .*, the books' first day$/)).toBeVisible()
  await expect(aisha.getByText('Debits equal credits')).toBeVisible()
  await expect(aisha.getByRole('link', { name: '1240 Prepayments' }).first()).toBeVisible()
  await expectAccessible(aisha)
  await expectNoSidewaysScroll(aisha)
  await openBooks(aisha, COMPANY)

  // A month later, a missing prepayment: one balanced pair, sent and approved.
  await aisha.getByRole('button', { name: 'Adjust opening balances' }).click()
  await expect(
    aisha.getByRole('heading', { level: 1, name: `Adjust opening balances · ${startText}` }),
  ).toBeVisible()
  await aisha.getByRole('button', { name: 'Add line' }).first().click()
  await addLine(aisha, { account: '1240 Prepayments', side: 'Debit', amount: '2000000' })
  const lineSheet = await addLine(aisha, {
    account: '3200 Opening balance equity',
    side: 'Credit',
    amount: '2000000',
  })
  await lineSheet.getByRole('button', { name: 'Done' }).click()
  await expect(aisha.getByRole('status').filter({ hasText: /^Balanced$/ })).toBeVisible()
  await aisha.getByRole('button', { name: 'Send for approval' }).click()
  await approval.getByLabel('Why?').fill('Insurance prepaid in November, missed in the file.')
  await approval.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(aisha, /for approval/)).toBeVisible()
  await approveOpenings(owner, COMPANY)
  await expect(toastOf(owner, `Opening balances adjusted for ${COMPANY}`).first()).toBeVisible()
  await aisha.reload()
  await expect(aisha.getByText(/^Posted as JE-\d{4} on/)).toBeVisible()
})

test('dark mode and axe on Books settings and Opening balances', async ({ signIn }, testInfo) => {
  const aisha = await signIn('finance')
  await aisha.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
  await openBooks(aisha, 'Parkview Residences SPV Ltd')
  await expect(aisha.locator('html')).toHaveClass(/dark/)
  await expectAccessible(aisha)
  await expectNoSidewaysScroll(aisha)
  await testInfo.attach('books-dark', {
    body: await aisha.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })
  await aisha.getByRole('button', { name: 'Start opening balances' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: /^Opening balances/ })).toBeVisible()
  await expectAccessible(aisha)
  await expectNoSidewaysScroll(aisha)
  await testInfo.attach('opening-dark', {
    body: await aisha.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })
})

/** "30 Nov 2026" as the date field takes it, read in the browser so the month names match. */
async function isoOf(page: import('@playwright/test').Page, text: string): Promise<string> {
  return page.evaluate((t) => {
    const d = new Date(`${t} 12:00 UTC`)
    return d.toISOString().slice(0, 10)
  }, text)
}
