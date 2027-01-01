import type { Page } from '@playwright/test'
import { expectAccessible, expectNoSidewaysScroll, phone } from '../support/allocation-click'
import { entryRow, expect, JOURNALS, openEntry, test } from '../support/ledger-views'

// J-FIN-13 · Check the books (Finance slice 4 plan §9): Aisha, the accountant, finds an entry from
// its receipt number, opens the trial balance as at today (debits equal credits), follows an
// account into its ledger across pages, opens an entry and its source, reads a reversal both
// ways, and sees the bank balances and Cash. A Viewer sees Cash and balances but no Accounting.
// 1280 and 375 px, dark mode, axe.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

const TB = '/finance/accounting/trial-balance'

async function checked(page: Page) {
  await expectAccessible(page)
  await expectNoSidewaysScroll(page)
}

/** The ledger's lines: table rows on a computer, cards on a phone. */
const ledgerLines = (page: Page) =>
  page
    .getByRole('table', { name: /^Lines on / })
    .locator('tbody tr')
    .or(page.getByRole('list', { name: /^Lines on / }).locator(':scope > li'))
    .filter({ has: page.getByRole('link', { name: /^JE-\d{4}$/ }) })

test('Aisha checks the books', async ({ signIn, fixture }, testInfo) => {
  const isPhone = phone(testInfo)
  const { companies, standing, reversed } = fixture.views
  const victoria = companies.victoria
  const aisha = await signIn('finance')

  // 1. Accounting opens on Journals; she picks Victoria Gardens.
  await aisha.goto('/finance/accounting')
  if (isPhone) await aisha.getByRole('link', { name: /^Journals/ }).click()
  await aisha
    .getByRole('list', { name: 'Companies' })
    .getByRole('link', { name: new RegExp(`^${victoria.name}`) })
    .click()
  await expect(aisha.getByText(`${victoria.name} · Numbered in the order posted`)).toBeVisible()

  // 2. Her receipt's number finds its entry: its lines, then the receipt and back.
  await aisha.getByRole('searchbox', { name: 'Search journals' }).fill(standing.receipt)
  await expect(entryRow(aisha, isPhone, standing.number)).toBeVisible()
  await openEntry(aisha, isPhone, standing.number)
  await expect(aisha.getByText('Balanced', { exact: true })).toBeVisible()
  await expect(aisha.getByRole('heading', { level: 2, name: 'Lines' })).toBeVisible()
  await aisha.getByRole('link', { name: 'Open receipt' }).click()
  await expect(aisha.getByText(standing.receipt).first()).toBeVisible()
  await aisha.goBack()
  await expect(aisha.getByText('Balanced', { exact: true })).toBeVisible()

  // 3. The trial balance as at today: debits equal credits.
  await aisha.goto(`${TB}?entity=${victoria.id}`)
  await expect(aisha.getByText(new RegExp(`^${victoria.name} · as at `))).toBeVisible()
  await expect(aisha.getByText('Debits equal credits')).toBeVisible()
  await checked(aisha)

  // An account opens its ledger for the same days; page 2 carries page 1's last balance.
  await aisha.getByRole('link', { name: '1240 Prepayments' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Account ledger' })).toBeVisible()
  await expect(aisha.getByRole('combobox', { name: 'Account' })).toContainText('1240 Prepayments')
  await expect(ledgerLines(aisha)).toHaveCount(50)
  const lastOnPage1 = (await ledgerLines(aisha).last().textContent()) ?? ''
  const balance = lastOnPage1.match(/₦[\d,]+\.\d{2} (Dr|Cr)(?!.*₦)/)?.[0] ?? '?'
  await checked(aisha)
  await aisha.getByRole('button', { name: 'Next' }).click()
  await expect(aisha.getByText(`Balance brought forward ${balance}`)).toBeVisible()

  // Latest: the newest lines; the closing above is the last line's balance.
  await aisha.getByRole('button', { name: 'Latest' }).click()
  await expect(aisha.getByRole('button', { name: 'Latest' })).toBeDisabled()
  // The last page's lines replace the shown page once its read lands.
  await expect(aisha.locator('main [aria-busy="true"]')).toHaveCount(0)
  const closing = await aisha
    .getByRole('region', { name: 'Period figures' })
    .getByText(/^Closing at /)
    .locator('..')
    .textContent()
  const newest = (await ledgerLines(aisha).last().textContent()) ?? ''
  const closingBalance = closing?.match(/₦[\d,]+\.\d{2} (Dr|Cr)/)?.[0] ?? '?'
  expect(newest).toContain(closingBalance)

  // An entry from the ledger, then its source.
  await ledgerLines(aisha)
    .first()
    .getByRole('link', { name: /^JE-\d{4}$/ })
    .click()
  await expect(aisha.getByRole('heading', { level: 1, name: /^JE-\d{4} · / })).toBeVisible()
  await aisha.goBack()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Account ledger' })).toBeVisible()

  // 4. A reversed receipt says so both ways.
  await aisha.goto(`${JOURNALS}/${reversed.id}?entity=${victoria.id}`)
  await expect(
    aisha.getByText(new RegExp(`^Reversed by ${reversed.mirrorNumber} on `)),
  ).toBeVisible()
  await aisha.getByRole('link', { name: reversed.mirrorNumber, exact: true }).click()
  await expect(aisha.getByText(new RegExp(`^Reverses ${reversed.number} of `))).toBeVisible()

  // 5. Bank accounts shows balances; Cash on the overview opens it.
  await aisha.goto('/finance/bank-accounts')
  const card = aisha.getByRole('region', { name: victoria.name })
  await expect(card.getByText(/^₦[\d,]+\.\d{2} in \d+ accounts?$/)).toBeVisible()
  await expect(
    aisha
      .getByRole('region', { name: companies.parkview.name })
      .getByText('Balances show once the books start'),
  ).toBeVisible()
  await checked(aisha)
  await aisha.goto('/finance')
  const cash = aisha.getByRole('group', { name: 'Cash' })
  await expect(cash.getByText(/^\d+ accounts?$/)).toBeVisible()
  await cash.getByRole('link', { name: 'Cash' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Bank accounts' })).toBeVisible()

  // 7. Dark mode on the trial balance and the ledger.
  await aisha.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
  for (const address of [`${TB}?entity=${victoria.id}`, aisha.url()]) {
    await aisha.goto(address)
    await expect(aisha.locator('html')).toHaveClass(/dark/)
    await checked(aisha)
  }
})

test('a Viewer sees Cash and the balances, but no Accounting', async ({ signIn, fixture }) => {
  const { companies } = fixture.views
  const chioma = await signIn('viewer')
  await chioma.goto('/finance')
  await expect(chioma.getByRole('group', { name: 'Cash' })).toBeVisible()
  await expect(chioma.getByRole('link', { name: 'Accounting' })).toHaveCount(0)
  await chioma.goto('/finance/bank-accounts')
  await expect(
    chioma
      .getByRole('region', { name: companies.victoria.name })
      .getByText(/^₦[\d,]+\.\d{2} in \d+ accounts?$/),
  ).toBeVisible()
  // No View ledger for her: Accounting is closed. Statements (slice 14) is Finance view, so the
  // menu holds only that.
  await chioma
    .getByRole('region', { name: companies.victoria.name })
    .getByRole('button', { name: /^Actions for / })
    .first()
    .click()
  await expect(chioma.getByRole('menuitem')).toHaveText(['Statements'])
  await chioma.keyboard.press('Escape')
  await chioma.goto(`${TB}?entity=${companies.victoria.id}`)
  await expect(chioma.getByText('Debits equal credits')).toHaveCount(0)
})
