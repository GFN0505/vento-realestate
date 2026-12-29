import { phone } from '../support/allocation-click'
import { addSheet, menuOf, rateRows, withdrawSheet } from '../support/fx-rates'
import {
  balance,
  expect,
  expectFigures,
  OCTOBER,
  openRevaluation,
  postButton,
  postSheet,
  REVALUATION,
  test,
  toastOf,
} from '../support/fx-revaluation'
import { checked } from '../support/manual-journal'
import { checklist, LOCKING, lockButton, lockSheet } from '../support/period-lock'
import { openSubscription, recordSheetOf } from '../support/receipts'

// J-FIN-08 step 2 and J-FIN-04 (Finance slice 7 plan §9): Aisha closes October at Parkview
// Residences. The checklist's revaluation item opens the run page; she posts the revaluation
// (Access GBP up, refunds payable up, the net to 7110), the item turns done and she locks October,
// after which 31 Oct is refused. November needs its rate first: Add GBP rate from the page fills
// it. A receipt dated Sunday 1 Nov is offered Friday's CBN rate, and her edit is marked; the
// 30 Oct rate, now used, can only be withdrawn. 1280 px and 375 px, axe in light and dark.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test('Aisha revalues October from the checklist, locks it, then fills November’s rate', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('finance')
  const isPhone = phone(test.info())
  const parkview = fixture.companies.parkview

  // 1. Month locking for October: the revaluation item is open and links to the run page.
  await page.goto(`${LOCKING}?entity=${parkview.id}&through=2026-10-31`)
  const item = checklist(page).getByRole('listitem').filter({ hasText: 'Revaluation' })
  await expect(item).toContainText(
    "2 foreign balances aren't at the 31 Oct 2026 rate · net gain ₦207,900.00",
  )
  await item.getByRole('link', { name: 'Revalue at 31 Oct 2026' }).click()
  await expect(page).toHaveURL(new RegExp(`${REVALUATION}\\?.*on=2026-10-31`))

  // 2. Each balance at the closing rate, labelled; buyer money held is never revalued.
  await expect(page.getByRole('heading', { level: 1, name: 'Revaluation' })).toBeVisible()
  await expect(page.getByRole('main').getByText(parkview.name, { exact: true })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Closing rates' })).toContainText(OCTOBER.label)
  const { account: bankAccount, ...bank } = OCTOBER.bank
  await expectFigures(balance(page, isPhone, bankAccount), { ...bank, label: OCTOBER.label })
  const { account: refundAccount, ...refund } = OCTOBER.refund
  await expectFigures(balance(page, isPhone, refundAccount), refund)
  await expect(page.getByText(OCTOBER.total)).toBeVisible()
  await expect(page.getByText(/^Never revalued: buyer money held/)).toBeVisible()
  await checked(page)

  // 3. Post: the confirmation names the entry's lines and the amount; the toast opens the entry.
  await postButton(page).click()
  const sheet = postSheet(page)
  await expect(sheet).toHaveAccessibleName('Post the revaluation at 31 Oct 2026?')
  const entry = sheet.getByRole('list', { name: 'The entry' })
  await expect(entry.getByRole('listitem')).toHaveCount(3)
  await expect(entry).toContainText(`Debit${OCTOBER.bank.account}₦378,000.00`)
  await expect(entry).toContainText(/CreditSUB-\d{4} · Refunds payable₦170,100\.00/)
  await expect(entry).toContainText('Credit7110 FX gains and losses: unrealised₦207,900.00')
  await checked(page)
  await sheet.getByRole('button', { name: OCTOBER.post }).click()
  await expect(sheet).toBeHidden()
  const toast = toastOf(page, /^Revaluation at 31 Oct 2026 posted · JE-\d{4} · ₦207,900\.00 gain$/)
  await expect(toast).toBeVisible()
  const runs = page.getByRole('list', { name: 'Posted runs' })
  await expect(runs.getByRole('listitem')).toHaveCount(1)
  await expect(runs).toContainText('2 balances · +₦207,900.00 gain')
  await page
    .getByRole('region', { name: /^Notifications/ })
    .getByRole('button', { name: /^Open JE-\d{4}$/ })
    .click()
  await expect(page.getByRole('heading', { level: 1, name: /^JE-\d{4} · / })).toBeVisible()
  await expect(page.getByRole('main')).toContainText('Revaluation at 31 Oct 2026')
  await page.goBack()
  await expect(
    page.getByText(/^Last revalued 31 Oct 2026 · JE-\d{4} by Aisha Bello$/),
  ).toBeVisible()

  // 4. Month locking: the item is done, and October locks.
  await page.goto(`${LOCKING}?entity=${parkview.id}&through=2026-10-31`)
  await expect(item).toContainText('Foreign balances are at the 31 Oct 2026 rate.')
  await lockButton(page, 'October').click()
  const lock = lockSheet(page)
  const reason = lock.getByLabel(/^Reason to lock/)
  if (await reason.count()) await reason.fill('Opening items checked with the accountant')
  await lock.getByRole('button', { name: 'Lock October', exact: true }).click()
  await expect(lock).toBeHidden()

  // 5. 31 Oct is locked with nothing left to move: said so, with no total; Post stays off.
  await openRevaluation(page, parkview, '&on=2026-10-31')
  const locked = 'October 2026 is locked. Its balances are already revalued.'
  await expect(postButton(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(postButton(page)).toHaveAccessibleDescription(locked)
  await expect(
    page.getByRole('main').getByRole('region', { name: 'Post', exact: true }),
  ).not.toContainText('Gain')

  // 6. November: no rate in its window. Add GBP rate fills currency and date; the table fills.
  await page.getByLabel('Date').selectOption('2026-11-30')
  await expect(page.getByText('No GBP rate for 30 Nov 2026 or the 7 days before.')).toBeVisible()
  await expect(postButton(page)).toHaveAccessibleDescription(
    'Add the GBP closing rate for 30 Nov 2026 first.',
  )
  await page.getByRole('button', { name: 'Add GBP rate' }).click()
  const add = addSheet(page)
  await expect(add.getByRole('radio', { name: /^GBP/ })).toBeChecked()
  await expect(add.getByLabel('Date')).toHaveValue('2026-11-30')
  await add.getByLabel(/^Rate \(₦ per 1/).fill('1990')
  await add.getByRole('button', { name: 'Add rate', exact: true }).click()
  await expect(add).toBeHidden()
  await expect(page.getByRole('list', { name: 'Closing rates' })).toContainText('CBN · 30 Nov 2026')
  await expect(balance(page, isPhone, OCTOBER.bank.account)).toContainText('₦50,148,000.00')
  await expect(postButton(page)).not.toHaveAttribute('aria-disabled', 'true')
})

test('a Sunday receipt is offered Friday’s CBN rate, an edit is marked, and a used rate is only withdrawn', async ({
  signIn,
}) => {
  const page = await signIn('finance')
  const isPhone = phone(test.info())

  // J-FIN-04: Chidi's £2,450.00 received Sunday 1 Nov 2026.
  await openSubscription(page, 'Chidi Eze')
  await page.getByRole('button', { name: 'Record receipt' }).click()
  const rec = recordSheetOf(page)
  await rec.getByLabel('Amount').fill('2450')
  await rec.getByLabel('Received on').fill('2026-11-01')
  await expect(rec.getByText('₦1,975/£')).toBeVisible()
  await expect(rec.getByText('CBN · Fri 30 Oct 2026', { exact: true })).toBeVisible()
  await rec.getByRole('button', { name: 'Edit the exchange rate' }).click()
  await rec.getByLabel(/^FX rate/).fill('2016.50')
  await expect(rec.getByText('Edited')).toBeVisible()
  await expect(rec.getByText('differs from CBN by 2.1%')).toBeVisible()
  // Back to the offered rate: the receipt keeps the rate's link, so the rate becomes used.
  await rec.getByRole('button', { name: 'Use CBN rate' }).click()
  await expect(rec.getByText('Edited')).toHaveCount(0)
  await rec.getByRole('radio', { name: 'Foreign transfer' }).click()
  await rec.getByLabel('Reference').fill('SWIFT-CE-2450')
  await rec.getByRole('button', { name: 'Record £2,450.00 (≈ ₦4,838,750) receipt' }).click()
  await expect(toastOf(page, /RCT-\d{4} · .+ recorded/)).toBeVisible()

  // Tunde's job: the 30 Oct rate was used, so only Withdraw is offered; it stays, struck through.
  await page.goto('/finance/accounting/fx-rates')
  await menuOf(page, 'CBN GBP 30 Oct 2026').click()
  await expect(page.getByRole('menuitem')).toHaveText(['Withdraw'])
  await page.getByRole('menuitem', { name: 'Withdraw' }).click()
  const sheet = withdrawSheet(page)
  await sheet.getByLabel('Reason').fill('Typed the NFEM closing rate, not the official one')
  await sheet.getByRole('button', { name: 'Withdraw rate' }).click()
  await expect(sheet).toBeHidden()
  await page.getByRole('button', { name: 'Show withdrawn' }).click()
  const row = rateRows(page, isPhone).filter({ hasText: '₦1,975.00' })
  await expect(row).toContainText('Withdrawn')
  await expect(row).toContainText('Typed the NFEM closing rate, not the official one')
})
