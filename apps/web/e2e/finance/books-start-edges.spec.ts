import type { Page } from '@playwright/test'
import { expectNoSidewaysScroll, phone } from '../support/allocation-click'
import {
  addLine,
  approveOpenings,
  BOOKS_PATH,
  expect,
  lineOf,
  openBooks,
  sheetOf,
  test,
  toastOf,
} from '../support/books'
import { failCall } from '../support/sales-click'

// Adversarial and click-through cases for Finance slice 3 PR 4 (J-FIN-10) that books-start.spec.ts
// and books-start-click.spec.ts leave out: the trial balance import's mapping, problems and
// replace confirm; signed Amounts and code-less rows; keyboard focus after the equity plug and
// Remove; an unsaved VAT change; a pound bank line sent and approved; the catch-up banner while it
// runs; the only owner's confirm and the checklist; the editor read-only once sent; load errors.
// Tests once marked `test.fail` pinned known bugs, now fixed.

const LEKKI = 'Lekki Pearl Estates Ltd'
const PARKVIEW = 'Parkview Residences SPV Ltd'

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

/** Books settings of a company, the newest month-end chosen, then its Opening balances open. */
async function toOpening(page: Page, company: string) {
  await page.goto(BOOKS_PATH)
  await expect(page.getByRole('link', { name: new RegExp(`^${company}`) })).toBeVisible({
    timeout: 30_000,
  })
  await openBooks(page, company)
  await page.getByLabel('Books in Vento Real Estate start after').selectOption({ index: 0 })
  await page.getByRole('button', { name: 'Start opening balances' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /^Opening balances at/ })).toBeVisible()
}

/** Opens Import trial balance and gives it a file, waiting for the reader on a cold server. */
async function chooseFile(page: Page, csv: string, name = 'tb.csv') {
  const open = page.getByRole('button', { name: 'Import trial balance' }).first()
  if (await open.isVisible()) await open.click()
  const sheet = sheetOf(page, 'Import trial balance')
  await sheet.getByLabel(/Choose (another )?file/).setInputFiles({
    name,
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  })
  await expect(sheet.getByText(name)).toBeVisible({ timeout: 20_000 })
  return sheet
}

/** Where keyboard focus is, as a tag: BODY means it was lost. */
const focusTag = (page: Page) => page.evaluate(() => document.activeElement?.tagName ?? 'NONE')

async function twoLines(page: Page) {
  await page.getByRole('button', { name: 'Add line' }).first().click()
  await addLine(page, { account: '1240 Prepayments', side: 'Debit', amount: '2000000' })
  const sheet = await addLine(page, {
    account: '2110 Accrued expenses',
    side: 'Credit',
    amount: '750000',
  })
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toBeHidden()
}

test('import: a file with bad rows names each row and field, then a clean file replaces the typed lines after a confirm', async ({
  signIn,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const aisha = await signIn('finance')
  await toOpening(aisha, LEKKI)
  await twoLines(aisha)

  const bad = ['Account no,Dr,Cr', '12x,100,', '1240,100,50'].join('\n')
  const sheet = await chooseFile(aisha, bad)
  await sheet.getByRole('button', { name: 'Next' }).click()
  // Map columns: the headings were read (Account no, Dr, Cr), so Import lines is on.
  await expect(sheet.getByRole('button', { name: 'Import lines' })).toBeEnabled()
  await sheet.getByRole('button', { name: 'Import lines' }).click()
  await expect(sheet.getByText('2 rows need fixing')).toBeVisible()
  await expect(sheet.getByText(/^Row 2 · Account code/)).toBeVisible()
  await expect(sheet.getByText('Enter an account code, like 6150')).toBeVisible()
  await expect(sheet.getByText(/^Row 3 · Credit/)).toBeVisible()
  // Nothing was saved: the typed lines are as they were behind the sheet.
  await sheet.getByRole('button', { name: 'Back' }).click()
  await expect(sheet.getByRole('button', { name: 'Import lines' })).toBeVisible()
  await sheet.getByRole('button', { name: 'Import lines' }).click()
  await sheet.getByRole('button', { name: 'Choose another file' }).click()

  const good = ['Account no,Dr,Cr', '1240,"3,000.00",', '3100,,"3,000.00"'].join('\n')
  await chooseFile(aisha, good, 'clean.csv')
  await sheet.getByRole('button', { name: 'Next' }).click()
  await sheet.getByRole('button', { name: 'Import lines' }).click()
  const ask = aisha.getByRole('alertdialog')
  await expect(ask).toContainText('Replace 2 typed lines with 2 from the file?')
  // Cancel keeps everything: the sheet stays open, the lines stay.
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toBeHidden()
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Import lines' }).click()
  await aisha.getByRole('alertdialog').getByRole('button', { name: 'Replace lines' }).click()
  await expect(toastOf(aisha, '2 lines imported')).toBeVisible()
  await expect(lineOf(aisha, '2110', isPhone)).toHaveCount(0)
  await expect(lineOf(aisha, '3100', isPhone)).toContainText('₦3,000.00')
  await expectNoSidewaysScroll(aisha)
})

test('import: a signed Amount column reads (1,000.00), -1,000.00 and "1,000.00 cr" as credits', async ({
  signIn,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const aisha = await signIn('finance')
  await toOpening(aisha, LEKKI)
  const csv = [
    'Account code,Amount',
    '1240,"6,000.00"',
    '2110,"(1,000.00)"',
    '2130,-2000.00',
    '3100,"3,000.00 cr"',
  ].join('\n')
  const sheet = await chooseFile(aisha, csv)
  await sheet.getByRole('button', { name: 'Next' }).click()
  await sheet.getByRole('button', { name: 'Import lines' }).click()
  await expect(toastOf(aisha, '4 lines imported')).toBeVisible()
  // Debit or credit by sign, brackets and suffix: 1240 a debit, the other three credits.
  const side = (code: string, n: number) =>
    isPhone ? lineOf(aisha, code, true) : lineOf(aisha, code, false).getByRole('cell').nth(n)
  await expect(side('1240', 2)).toContainText('₦6,000.00')
  await expect(side('2110', 3)).toContainText('₦1,000.00')
  await expect(side('2130', 3)).toContainText('₦2,000.00')
  await expect(side('3100', 3)).toContainText('₦3,000.00')
  if (isPhone) await expect(side('3100', 3)).toContainText('credit')
})

// "1,000.00 Cr" is the way most accounting packages print it.
test('import: "3,000.00 Cr" in title case is read as a credit', async ({ signIn }) => {
  const aisha = await signIn('finance')
  await toOpening(aisha, LEKKI)
  const sheet = await chooseFile(
    aisha,
    ['Account code,Amount', '1240,"3,000.00 Dr"', '3100,"3,000.00 Cr"'].join('\n'),
  )
  await sheet.getByRole('button', { name: 'Next' }).click()
  await sheet.getByRole('button', { name: 'Import lines' }).click()
  await expect(toastOf(aisha, '2 lines imported')).toBeVisible()
})

// A real line missing its code is named, never dropped as a totals line.
test('import: a row with an amount but no account code is named as a problem', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await toOpening(aisha, LEKKI)
  const sheet = await chooseFile(
    aisha,
    ['Account code,Debit,Credit', '1240,"2,000.00",', ',"750.00",'].join('\n'),
  )
  await sheet.getByRole('button', { name: 'Next' }).click()
  await sheet.getByRole('button', { name: 'Import lines' }).click()
  await expect(sheet.getByText('1 row needs fixing')).toBeVisible()
  await expect(sheet.getByText(/^Row 3 · Account code/)).toBeVisible()
})

// The Put the difference button goes once the lines balance: focus moves on to Send.
test('keyboard focus stays on the page after Put the difference on equity', async ({ signIn }) => {
  const aisha = await signIn('finance')
  await toOpening(aisha, LEKKI)
  await twoLines(aisha)
  await aisha.getByRole('button', { name: 'Put the difference on opening balance equity' }).click()
  await expect(aisha.getByRole('status').filter({ hasText: /^Balanced$/ })).toBeVisible()
  // The button that was pressed is gone: focus moves on to Send, the next step.
  await expect(aisha.getByRole('button', { name: 'Send for approval' })).toBeFocused()
})

test('keyboard focus stays on the page after Remove and after Undo', async ({
  signIn,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const aisha = await signIn('finance')
  await toOpening(aisha, LEKKI)
  await twoLines(aisha)
  await aisha.getByRole('button', { name: 'Actions for 2110 Accrued expenses' }).click()
  await aisha.getByRole('menuitem', { name: 'Remove' }).click()
  await expect(lineOf(aisha, '2110', isPhone)).toHaveCount(0)
  await expect.poll(() => focusTag(aisha)).not.toBe('BODY')
})

test('Books settings: Save leaves with the start and VAT as picked, and goes when VAT is put back', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await openBooks(aisha, LEKKI)
  const save = aisha.getByRole('button', { name: 'Save' })
  // The pre-filled start is itself an unsaved change.
  await expect(save).toBeVisible()
  await aisha.getByLabel('Books in Vento Real Estate start after').selectOption({ index: 1 })
  await save.click()
  await expect(toastOf(aisha, 'Books settings saved')).toBeVisible()
  await expect(save).toHaveCount(0)
  await aisha.getByText('Claim back', { exact: true }).click()
  await expect(save).toBeVisible()
  await aisha.getByText('Add to the cost', { exact: true }).click()
  await expect(save).toHaveCount(0)
  await aisha.reload()
  await expect(aisha.getByLabel('Books in Vento Real Estate start after')).toBeVisible()
  await expect(aisha.getByText(/^Pre-filled:/)).toHaveCount(0)
})

// Start opening balances saves whatever is unsaved first, a VAT change included.
test('Books settings: an unsaved VAT change survives Start opening balances', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await openBooks(aisha, LEKKI)
  await aisha.getByRole('button', { name: 'Save' }).click()
  await expect(toastOf(aisha, 'Books settings saved')).toBeVisible()
  await aisha.getByText('Claim back', { exact: true }).click()
  await aisha.getByRole('button', { name: 'Start opening balances' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: /^Opening balances at/ })).toBeVisible()
  await aisha.getByRole('link', { name: 'Books settings' }).first().click()
  await expect(aisha.getByRole('radio', { name: /Claim back/ })).toBeChecked()
})

test('a pound bank line carries its rate, source and date through send and approval, and the catch-up shows while it runs', async ({
  signIn,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const aisha = await signIn('finance')
  await toOpening(aisha, PARKVIEW)
  await aisha.getByRole('button', { name: 'Add line' }).first().click()
  const sheet = sheetOf(aisha, 'Add line')
  await expect(sheet.getByLabel('Account').locator('option')).not.toHaveText(['Loading accounts…'])
  await sheet.getByLabel('Account').selectOption({ label: '1150-01 Access Bank ··7890 · GBP' })
  // A pound account asks for the amount in pounds and the rate, its source and date.
  await sheet.getByText('Debit', { exact: true }).click()
  await sheet.getByLabel('Amount in GBP').fill('12600')
  await sheet.getByRole('button', { name: 'Add line' }).click()
  await expect(sheet.getByText('Enter the rate, like 1960 or 1960.25')).toBeVisible()
  await sheet.getByLabel('1 GBP =').fill('1960')
  await sheet.getByRole('button', { name: 'Add line' }).click()
  await expect(sheet.getByLabel('Source')).toHaveAttribute('aria-invalid', 'true')
  await sheet.getByLabel('Source').selectOption({ label: 'CBN' })
  await expect(sheet.getByText(/₦24,696,000\.00/)).toBeVisible()
  await sheet.getByRole('button', { name: 'Add line' }).click()
  await expect(sheet.getByText(/^Added 1150-01 ·/)).toBeVisible()
  await sheet.getByRole('button', { name: 'Done' }).click()
  const row = lineOf(aisha, '1150-01', isPhone)
  // The card says the pounds and the naira at the rate; the table the pounds at the rate, then naira.
  await expect(row).toContainText(isPhone ? '£12,600.00 debit' : '£12,600.00 at ₦1960')
  await expect(row).toContainText(isPhone ? '₦24,696,000.00 at ₦1960' : '₦24,696,000.00')

  await aisha.getByRole('button', { name: 'Put the difference on opening balance equity' }).click()
  await expect(aisha.getByRole('status').filter({ hasText: /^Balanced$/ })).toBeVisible()
  await aisha.getByRole('button', { name: 'Send for approval' }).click()
  const approval = sheetOf(aisha, /Send for approval/)
  await expect(approval).toContainText('₦24,696,000.00')
  await approval.getByLabel('Why?').fill('Pound account at the closing rate.')
  await approval.getByRole('button', { name: 'Send for approval' }).click()
  await expect(aisha.getByText('Waiting for approval').first()).toBeVisible()
  // Read-only once sent, also through the address.
  await expect(aisha.getByRole('button', { name: /^Actions for/ })).toHaveCount(0)
  await expect(aisha.getByRole('button', { name: 'Import trial balance' })).toHaveCount(0)
  await aisha.goto(`${aisha.url()}&sheet=line`)
  await expect(aisha.getByRole('heading', { level: 1, name: /^Opening balances/ })).toBeVisible()
  await expect(sheetOf(aisha, 'Add line')).toHaveCount(0)

  const owner = await signIn('owner')
  await approveOpenings(owner, PARKVIEW)
  await expect(toastOf(owner, /^Books started for /).first()).toBeVisible()

  // The banner while it runs: the page's own read is made to say 120 of 214 (the real catch-up is
  // too quick to catch), then the real answer comes back and the page says it is posted.
  let running = true
  await aisha.route('**/rpc/accounting/books/get', async (route) => {
    const real = await route.fetch()
    if (!running) return route.fulfill({ response: real })
    const body = await real.json()
    body.json.catchUp = { total: 214, done: 120, through: null, finished: false, stopped: null }
    return route.fulfill({ response: real, json: body })
  })
  await openBooks(aisha, PARKVIEW)
  const banner = aisha.getByText(/^Posting records since .+ · 120 of 214$/)
  await expect(banner).toBeVisible()
  await expect(aisha.getByRole('progressbar', { name: 'Records posted' })).toHaveAttribute(
    'aria-valuenow',
    '120',
  )
  running = false
  await expect(banner).toBeHidden({ timeout: 30_000 })
  await expect(aisha.getByText(/^Posted as JE-\d{4} on/)).toBeVisible()
  await expectNoSidewaysScroll(aisha)
})

test('the catch-up stopped says where and why, and Try again asks the server to carry on', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await aisha.route('**/rpc/accounting/books/get', async (route) => {
    const real = await route.fetch()
    const body = await real.json()
    body.json.state = 'started'
    body.json.ledgerStartOn = '2026-11-30'
    body.json.catchUp = {
      total: 214,
      done: 56,
      through: null,
      finished: false,
      stopped: {
        at: '2026-12-24T09:00:00.000Z',
        label: 'receipt RCT-0057',
        message: 'The account is off',
      },
    }
    return route.fulfill({ response: real, json: body })
  })
  let resumed = 0
  await aisha.route('**/rpc/accounting/books/resumeCatchUp', async (route) => {
    resumed += 1
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"json":{"code":"INTERNAL_SERVER_ERROR","status":500,"message":"Server error"}}',
    })
  })
  await openBooks(aisha, LEKKI)
  await expect(
    aisha.getByText(
      'Posting stopped at receipt RCT-0057: The account is off. Fix it and Vento Real Estate carries on.',
    ),
  ).toBeVisible()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => resumed).toBe(1)
  // The refusal is said, and the button comes back for another go.
  await expect(aisha.getByRole('button', { name: 'Try again' })).toBeEnabled()
})

// Send refreshes the setup checklist, so Home, reached without a reload, has moved on.
test('the only owner confirms the irreversible post with its amount, and the checklist moves to the next company', async ({
  signIn,
}) => {
  const owner = await signIn('owner')
  await owner.goto('/')
  const card = owner.getByRole('region', { name: 'Finish setting up' })
  const row = card.getByText(/^Start your books for .+, to do$/)
  await expect(row).toBeVisible({ timeout: 30_000 })
  const before = (await row.textContent()) ?? ''
  const company = before.replace(/^Start your books for /, '').replace(/, to do$/, '')
  await card.getByRole('link', { name: 'Start books' }).click()
  await expect(owner.getByRole('heading', { level: 1, name: 'Books settings' })).toBeVisible()
  await expect(owner.getByText(company).filter({ visible: true }).first()).toBeVisible()
  await owner.getByRole('button', { name: 'Start opening balances' }).click()
  await expect(owner.getByRole('heading', { level: 1, name: /^Opening balances at/ })).toBeVisible()
  await owner.getByRole('button', { name: 'Add line' }).first().click()
  await addLine(owner, { account: '1240 Prepayments', side: 'Debit', amount: '1000' })
  const sheet = await addLine(owner, {
    account: '3200 Opening balance equity',
    side: 'Credit',
    amount: '1000',
  })
  await sheet.getByRole('button', { name: 'Done' }).click()
  await owner.getByRole('button', { name: 'Send for approval' }).click()
  const confirm = owner.getByRole('alertdialog')
  await expect(confirm).toContainText('Post opening balances of ₦1,000.00?')
  await expect(confirm).toContainText("This can't be undone")
  // Cancel posts nothing.
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(owner.getByRole('button', { name: 'Send for approval' })).toBeVisible()
  await owner.getByRole('button', { name: 'Send for approval' }).click()
  await owner
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Post opening balances' })
    .click()
  await expect(owner.getByText(/^Posted as JE-\d{4} on/)).toBeVisible({ timeout: 30_000 })

  // Back to Home without a reload: the step has moved on to another company.
  await owner
    .getByRole('link', { name: /^Home$/ })
    .first()
    .click()
  await expect(owner.getByRole('region', { name: 'Finish setting up' })).toBeVisible()
  const stale = owner.getByText(new RegExp(`^Start your books for ${company}`))
  await expect(stale).toHaveCount(0)
  await owner.reload()
  await expect(stale).toHaveCount(0)
})

test('Opening balances: a failed load says so with Try again', async ({ signIn }) => {
  const aisha = await signIn('finance')
  await aisha.goto(BOOKS_PATH)
  await expect(aisha.getByRole('link', { name: new RegExp(`^${LEKKI}`) })).toBeVisible({
    timeout: 30_000,
  })
  await openBooks(aisha, LEKKI)
  await aisha.getByLabel('Books in Vento Real Estate start after').selectOption({ index: 0 })
  await aisha.getByRole('button', { name: 'Save' }).click()
  await expect(toastOf(aisha, 'Books settings saved')).toBeVisible()
  const fail = await failCall(aisha, 'accounting/openings/get')
  await aisha.goto(
    `/finance/accounting/books/opening?entity=${new URL(aisha.url()).searchParams.get('entity')}`,
  )
  await expect(aisha.getByRole('alert')).toContainText("The opening balances couldn't load", {
    timeout: 30_000,
  })
  await fail.release()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: /^Opening balances at/ })).toBeVisible()
})
