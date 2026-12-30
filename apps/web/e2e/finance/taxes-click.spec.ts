import { openReverse, payFromPage, paymentRows, payments } from '../support/bill-payments'
import { openBill } from '../support/bills'
import { allEmails } from '../support/mailbox'
import { runCommand } from '../support/sign-in'
import {
  checked,
  dayText,
  dueIn,
  expect,
  exportSchedule,
  fromWema,
  monthName,
  notes,
  nrs,
  ogun,
  openRemit,
  openTaxes,
  paymentItems,
  plusDays,
  recordIn,
  remit,
  remitSheet,
  remittances,
  test,
  toastOf,
} from '../support/taxes'

// Every control on Taxes, Record remittance, the credit notes and Reverse remittance (Finance
// slice 10), with the refusals, as Finance, an owner, a viewer and members limited to a company
// or to projects.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

const serverError = {
  status: 500,
  contentType: 'application/json',
  body: '{"json":{"code":"INTERNAL_SERVER_ERROR","status":500,"message":"Server error"}}',
}

test('the page: months, earlier months, companies, payments with chips and paging, export', async ({
  signIn,
  fixture,
}) => {
  const { thisMonth, lastMonth } = fixture.taxes
  const page = await signIn('finance')
  const broken = { month: true, payments: true }
  await page.route('**/rpc/finance/taxes/month', (r) =>
    broken.month ? r.fulfill(serverError) : r.fallback(),
  )
  await page.route('**/rpc/finance/taxes/payments', (r) =>
    broken.payments ? r.fulfill(serverError) : r.fallback(),
  )
  await openTaxes(page)
  await expect(page.getByText('Taxes couldn’t load.', { exact: false })).toBeVisible()
  broken.month = false
  await page.getByRole('button', { name: 'Try again' }).click()

  // It opens on the earliest month with WHT left.
  const month = page.getByRole('group', { name: 'Month', exact: true })
  await expect(month).toContainText(monthName(lastMonth))
  await expect(nrs(page)).toContainText('23 payments · 2 vendors')
  // Companies with WHT come first; those with none collapse into one muted line.
  await expect(
    page.getByRole('heading', { level: 2, name: 'Victoria Gardens Dev. Ltd' }),
  ).toBeVisible()
  await expect(
    page.getByRole('heading', { level: 2, name: 'Parkview Residences SPV Ltd' }),
  ).toHaveCount(0)
  await expect(page.getByRole('main')).toContainText(
    new RegExp(`No WHT kept back in ${monthName(lastMonth)} by [^.]*Parkview Residences SPV Ltd`),
  )
  if (dueIn(lastMonth, 21) < fixture.today) {
    await expect(nrs(page)).toContainText(/\d+ days? overdue/)
  }
  await checked(page)

  await nrs(page).getByRole('button', { name: 'Show payments' }).click()
  await expect(nrs(page).getByText('These payments couldn’t load.')).toBeVisible()
  broken.payments = false
  await nrs(page).getByRole('button', { name: 'Try again' }).click()
  await expect(paymentItems(nrs(page))).toHaveCount(20)
  const pages = nrs(page).getByRole('navigation')
  await pages.getByRole('button', { name: /next/i }).click()
  await expect(page).toHaveURL(/page=2/)
  await expect(paymentItems(nrs(page))).toHaveCount(3)
  await checked(page)
  await pages.getByRole('button', { name: /previous/i }).click()
  await expect(paymentItems(nrs(page))).toHaveCount(20)
  await pages.getByRole('button', { name: /next/i }).click()

  // A chip goes back to page 1.
  await nrs(page)
    .getByRole('button', { name: /^Remitted/ })
    .click()
  await expect(page).toHaveURL(/filter=remitted/)
  await expect(page).not.toHaveURL(/page=2/)
  await expect(nrs(page).getByText('No payments match this filter.')).toBeVisible()
  await nrs(page)
    .getByRole('button', { name: /^Left to remit/ })
    .click()
  await expect(paymentItems(nrs(page))).toHaveCount(20)
  await nrs(page).getByRole('button', { name: /^All/ }).click()
  await expect(page).not.toHaveURL(/filter=/)
  const row = paymentItems(nrs(page)).filter({ hasText: 'BUA Distributors' })
  if ((await row.count()) === 0) await pages.getByRole('button', { name: /next/i }).click()
  await expect(row).toContainText('TIN 20417765-0001')
  await expect(row).toContainText(/2% on ₦[\d,]+\.\d{2} · supply of goods/)
  await expect(row).toContainText('₦100,000.00')
  await expect(row).toContainText('Left to remit')
  await row.getByRole('link', { name: fixture.taxes.bills.oldBua.number }).click()
  await expect(
    page.getByRole('heading', { level: 1, name: new RegExp(fixture.taxes.bills.oldBua.number) }),
  ).toBeVisible()
  await page.goBack()
  await expect(nrs(page).getByRole('button', { name: 'Hide payments' })).toBeVisible()
  await nrs(page).getByRole('button', { name: 'Hide payments' }).click()
  await expect(nrs(page).getByRole('list', { name: 'Payments' })).toHaveCount(0)

  const csv = await exportSchedule(page, nrs(page))
  expect(csv.name).toBe(`wht-schedule-nrs-${lastMonth}.csv`)
  await expect(toastOf(page, 'WHT schedule exported')).toBeVisible()

  // Arrows: next to this month, where next stops; previous to an empty month.
  await month.getByRole('button', { name: 'Next month' }).click()
  await expect(month).toContainText(monthName(thisMonth))
  await expect(month.getByRole('button', { name: 'Next month' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  const earlier = page.getByRole('navigation', { name: /^Earlier months to remit · Victoria/ })
  await expect(earlier).toContainText(monthName(lastMonth))
  await ogun(page).getByRole('button', { name: 'Show payments' }).click()
  await expect(paymentItems(ogun(page))).toContainText('TIN ••••4821')
  await expect(page.locator('body')).not.toContainText('7391-0026')
  await checked(page)
  await earlier.getByRole('link', { name: new RegExp(monthName(lastMonth)) }).click()
  await expect(month).toContainText(monthName(lastMonth))
  await month.getByRole('button', { name: 'Previous month' }).click()
  await month.getByRole('button', { name: 'Previous month' }).click()
  // No company has WHT: the first shows the empty month, the rest share one line.
  await expect(page.getByRole('main')).toContainText('No WHT kept back in')
})

test('Record remittance: every field, refusals, offline, discard, and records once', async ({
  signIn,
  fixture,
}) => {
  const { thisMonth, lastMonth } = fixture.taxes
  const page = await signIn('finance')
  const broken = { remitStart: true, remit: true }
  for (const key of Object.keys(broken) as (keyof typeof broken)[]) {
    await page.route(`**/rpc/finance/taxes/${key}`, (r) =>
      broken[key] ? r.fulfill(serverError) : r.fallback(),
    )
  }
  await openTaxes(page, `?month=${thisMonth}`)
  const record = nrs(page).getByRole('button', { name: 'Record remittance' })
  await record.click()
  const sheet = remitSheet(page)
  await expect(sheet.getByText('This remittance couldn’t open.', { exact: false })).toBeVisible()
  broken.remitStart = false
  await sheet.getByRole('button', { name: 'Try again' }).click()
  await expect(sheet.getByLabel('From account')).toBeVisible()
  await expect(sheet).toContainText(monthName(thisMonth))
  await expect(sheet).toContainText('Victoria Gardens Dev. Ltd')
  await expect(page).toHaveURL(/sheet=remit/)

  const submit = recordIn(page)
  const select = sheet.getByLabel('From account')
  const reference = sheet.getByLabel('NRS receipt reference')
  const day = sheet.getByLabel('Paid on')
  await expect(select.locator('option:checked')).toHaveText('Choose an account')

  // Nothing typed: both are asked for, the first one focused.
  await submit.click()
  await expect(sheet.getByText('Add the NRS receipt reference.')).toBeVisible()
  await expect(sheet.getByText('Choose the account it was paid from.')).toBeVisible()
  await expect(select).toBeFocused()
  await reference.fill('NRS-TRY')
  await expect(sheet.getByText('Add the NRS receipt reference.')).toHaveCount(0)
  await submit.click()
  await expect(select).toBeFocused()
  await fromWema(page)
  await expect(sheet.getByText('Choose the account it was paid from.')).toHaveCount(0)

  // Paid on: the future, before the month, no payments by that day.
  await expect(day).toHaveAttribute('max', fixture.today)
  await expect(day).toHaveAttribute('min', `${thisMonth}-01`)
  await day.fill(plusDays(fixture.today, 1))
  await expect(sheet.getByText('Enter a date on or before today.')).toBeVisible()
  await day.fill(dueIn(lastMonth, 0))
  await expect(sheet.getByText(/^Date it on or after/)).toBeVisible()
  await day.fill('')
  await expect(sheet.getByText('Pick the day the tax office was paid.')).toBeVisible()
  if (fixture.today.slice(8) !== '01') {
    await day.fill(plusDays(fixture.today, -1))
    await expect(sheet.getByText(/^Nothing is left to remit to the NRS/)).toBeVisible()
    await expect(submit).toHaveAttribute('aria-disabled', 'true')
    await expect(reference).toHaveValue('NRS-TRY')
  }
  await day.fill(fixture.today)
  await expect(submit).toHaveText('Record ₦892,000.00 remittance')
  await expect(submit).not.toHaveAttribute('aria-disabled', 'true')

  await sheet.getByRole('button', { name: 'Add a note' }).click()
  const note = sheet.getByLabel('Note (optional)')
  await expect(note).toBeFocused()
  await note.fill('Paid on the NRS portal')
  await checked(page)

  await page.context().setOffline(true)
  await expect(sheet.getByText('You’re offline. Record it', { exact: false })).toBeVisible()
  await expect(submit).toHaveAttribute('aria-disabled', 'true')
  await page.context().setOffline(false)
  await expect(submit).not.toHaveAttribute('aria-disabled', 'true')

  const discard = page.getByRole('alertdialog')
  for (const leave of [
    () => sheet.getByRole('button', { name: 'Cancel', exact: true }).click(),
    () => page.keyboard.press('Escape'),
    () => page.goBack(),
  ]) {
    await leave()
    await expect(discard).toBeVisible()
    await discard.getByRole('button', { name: 'Keep editing' }).click()
    await expect(discard).toBeHidden()
    await expect(note).toHaveValue('Paid on the NRS portal')
  }
  await sheet.getByRole('button', { name: 'Cancel', exact: true }).click()
  await discard.getByRole('button', { name: /Discard/ }).click()
  await expect(sheet).toBeHidden()
  await expect(page).not.toHaveURL(/sheet=remit/)
  await expect(record).toBeFocused()

  // Untouched, it just closes.
  for (const leave of [
    () => page.keyboard.press('Escape'),
    () => page.goBack(),
    () => sheet.getByRole('button', { name: 'Cancel', exact: true }).click(),
  ]) {
    await openRemit(page, nrs(page))
    await leave()
    await expect(sheet).toBeHidden()
    await expect(discard).toBeHidden()
  }

  // A failed Record keeps what was typed; a double click records once.
  await openRemit(page, nrs(page))
  await fromWema(page)
  await reference.fill('NRS-ONCE')
  await submit.click()
  await expect(sheet.getByRole('alert')).toBeVisible()
  await expect(reference).toHaveValue('NRS-ONCE')
  broken.remit = false
  await submit.dblclick()
  await expect(sheet).toBeHidden()
  await expect(remittances(nrs(page))).toHaveCount(1)

  // An old link to a remitted period says there's nothing to remit.
  const token = `${fixture.entities.victoria.id}~nrs`
  // Not openTaxes: the sheet hides the page's heading behind it.
  // The sheet doesn't open on it: a toast says so and the address drops the sheet.
  await page.goto(`/finance/taxes?month=${thisMonth}&sheet=remit&period=${token}`)
  await expect(toastOf(page, 'Nothing is left to remit this month.')).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(page).not.toHaveURL(/sheet=remit/)
})

test('recording on the month the page opened on keeps that remittance in view', async ({
  signIn,
  fixture,
}) => {
  const { lastMonth } = fixture.taxes
  const page = await signIn('finance')
  await openTaxes(page)
  const month = page.getByRole('group', { name: 'Month', exact: true })
  await expect(month).toContainText(monthName(lastMonth))
  await remit(page, nrs(page), 'NRS-STAY')
  await expect(toastOf(page, /23 credit notes ready/)).toBeVisible()
  // Still the month just recorded, with its remittance and reference.
  await expect(remittances(nrs(page))).toContainText('ref NRS-STAY')
  await expect(month).toContainText(monthName(lastMonth))
})

test('a month that changed under the sheet is stale: it says so and shows the new figure', async ({
  signIn,
  fixture,
}) => {
  const { thisMonth } = fixture.taxes
  const page = await signIn('finance')
  await openTaxes(page, `?month=${thisMonth}`)
  const sheet = await openRemit(page, nrs(page))
  await fromWema(page)
  await sheet.getByLabel('NRS receipt reference').fill('NRS-STALE')
  await expect(recordIn(page)).toHaveText('Record ₦892,000.00 remittance')

  const other = await page.context().newPage()
  await other.setViewportSize(page.viewportSize() ?? { width: 1280, height: 720 })
  await openBill(other, fixture.bills.approved.id, fixture.bills.approved.number)
  await payFromPage(other)
  await expect(toastOf(other, /WHT kept back for the NRS, due \d{1,2} \w{3} \d{4}/)).toBeVisible()

  await recordIn(page).click()
  await expect(
    sheet.getByText(/changed since you opened it: ₦\d[\d,]*\.00 from 3 payments/),
  ).toBeVisible()
  await expect(sheet.getByLabel('NRS receipt reference')).toHaveValue('NRS-STALE')
  await expect(sheet).toContainText('from 3 payments to 2 vendors')
  await recordIn(page).click()
  await expect(sheet).toBeHidden()
  await expect(remittances(nrs(page))).toContainText('WHT-CN-0001 to WHT-CN-0003')
})

test('a payment recorded after the remittance is left to remit', async ({ signIn, fixture }) => {
  const { thisMonth } = fixture.taxes
  const page = await signIn('finance')
  await openTaxes(page, `?month=${thisMonth}`)
  await remit(page, nrs(page), 'NRS-FIRST')
  await openBill(page, fixture.bills.approved.id, fixture.bills.approved.number)
  await payFromPage(page)
  await openTaxes(page, `?month=${thisMonth}`)
  await expect(nrs(page)).toContainText(
    `1 payment recorded after the remittance of ${dayText(fixture.today)}`,
  )
  await expect(nrs(page).getByRole('button', { name: 'Record remittance' })).toBeVisible()
  await remit(page, nrs(page), 'NRS-SECOND')
  await expect(remittances(nrs(page))).toHaveCount(2)
})

test('a waiting payment reversal blocks Record remittance, with the request', async ({
  signIn,
  fixture,
}) => {
  const { thisMonth, bills } = fixture.taxes
  const page = await signIn('finance')
  await openBill(page, bills.bua.id, bills.bua.number)
  const reverse = await openReverse(page, '₦')
  await reverse.getByLabel('Reason').fill('Paid twice')
  await reverse.getByRole('button', { name: 'Send for approval' }).click()
  await expect(reverse).toBeHidden()
  await openTaxes(page, `?month=${thisMonth}`)
  await expect(nrs(page)).toContainText('A payment reversal is waiting for approval.')
  await nrs(page).getByRole('button', { name: 'Show payments' }).click()
  await expect(paymentItems(nrs(page)).filter({ hasText: 'BUA' })).toContainText('Reversal waiting')
  await nrs(page).getByRole('button', { name: 'Record remittance' }).click()
  const sheet = remitSheet(page)
  await expect(sheet.getByRole('alert')).toContainText(
    `${bills.bua.number} is waiting for approval. Decide it before remitting`,
  )
  await checked(page)
  await sheet.getByRole('link', { name: 'See the request' }).click()
  await expect(page).toHaveURL(/\/approvals\?.*id=/)
  await expect(page.getByRole('article', { name: /^Reverse/ })).toContainText('Paid twice')
})

test('credit notes: show, page, download, email, no address, and three a day', async ({
  signIn,
  fixture,
}) => {
  const { lastMonth } = fixture.taxes
  const page = await signIn('finance')
  await openTaxes(page, `?month=${lastMonth}`)
  await remit(page, nrs(page), 'NRS-NOTES')
  await expect(toastOf(page, /23 credit notes ready/)).toBeVisible()
  const row = remittances(nrs(page))
  await expect(row).toContainText('Not emailed yet')

  await page.route('**/rpc/finance/taxes/creditNotes', (r) => r.fulfill(serverError))
  await row.getByRole('button', { name: 'Show credit notes' }).click()
  await expect(row.getByText('These credit notes couldn’t load.')).toBeVisible()
  await page.unroute('**/rpc/finance/taxes/creditNotes')
  await row.getByRole('button', { name: 'Try again' }).click()
  await expect(notes(nrs(page))).toHaveCount(20)
  const pager = row.getByRole('navigation')
  await pager.getByRole('button', { name: /next/i }).click()
  await expect(notes(nrs(page))).toHaveCount(3)
  await pager.getByRole('button', { name: /previous/i }).click()
  await expect(notes(nrs(page))).toHaveCount(20)

  const bua = notes(nrs(page)).filter({ hasText: 'BUA Distributors' })
  if ((await bua.count()) === 0) await pager.getByRole('button', { name: /next/i }).click()
  const number = (await bua.textContent())?.match(/WHT-CN-\d{4}/)?.[0] ?? ''
  const download = page.waitForEvent('download')
  await bua.getByRole('button', { name: `Download ${number}` }).click()
  expect((await download).suggestedFilename()).toBe(`${number}.pdf`)

  // Email on one note, then Email credit notes for the rest.
  const before = (await allEmails(fixture.taxes.emails.bua)).length
  const emailOne = bua.getByRole('button', { name: `Email ${number}` })
  await emailOne.click()
  await expect(toastOf(page, '1 credit note emailed')).toBeVisible({ timeout: 30_000 })
  await expect(bua).toContainText(/Emailed \d/)
  await expect(row).toContainText('1 emailed')
  await row.getByRole('button', { name: 'Email credit notes' }).click()
  // The words for who is missing an address are covered on their own.
  await expect(row).toContainText(/no email address/, { timeout: 30_000 })
  await expect(row.getByRole('button', { name: 'Email the rest' })).toBeVisible()
  await row.getByRole('button', { name: 'Email the rest' }).click()
  await expect(toastOf(page, /no email address/).last()).toBeVisible()
  // The tap leaves the pointer over the top-centre toasts on a phone, which holds them open.
  await page.mouse.move(1, (page.viewportSize()?.height ?? 720) - 1)
  await checked(page)

  // Two more for BUA make three today; the fourth is refused.
  for (let sent = 2; sent <= 3; sent += 1) {
    await emailOne.click()
    await expect
      .poll(async () => (await allEmails(fixture.taxes.emails.bua)).length, { timeout: 30_000 })
      .toBe(before + sent)
    await expect(bua).toContainText(/Emailed \d/, { timeout: 30_000 })
  }
  await emailOne.click()
  await expect(toastOf(page, /3 times today/)).toBeVisible()
  expect((await allEmails(fixture.taxes.emails.bua)).length).toBe(before + 3)
  await row.getByRole('button', { name: 'Hide credit notes' }).click()
  await expect(row.getByRole('list', { name: 'Credit notes' })).toHaveCount(0)
})

test('one vendor with no email address is said as one vendor, however many notes', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('finance')
  await openTaxes(page, `?month=${fixture.taxes.lastMonth}`)
  await remit(page, nrs(page), 'NRS-VENDORS')
  const row = remittances(nrs(page))
  // 23 notes: one for BUA, 22 for Ikeja Piling, the only vendor with no address.
  await row.getByRole('button', { name: 'Email credit notes' }).click()
  await expect(row).toContainText(/no email address/, { timeout: 30_000 })
  await expect(row).toContainText('1 vendor has no email address')
})

test('the bill page: what is still to remit, Open Taxes, and step 6 opening the credit note', async ({
  signIn,
  fixture,
  isMobile,
}) => {
  const { thisMonth, bills } = fixture.taxes
  const page = await signIn('finance')
  await openBill(page, bills.bua.id, bills.bua.number)
  const due = dayText(dueIn(thisMonth, 21))
  await expect(payments(page)).toContainText(`To remit by ${due}`)
  const after = page.getByRole('region', { name: 'After payment' })
  await expect(after).toContainText(`Remit to NRS · due ${due}`)
  await expect(after).toContainText(`On the ${monthName(thisMonth)} WHT schedule`)
  await checked(page)
  await after.getByRole('link', { name: 'Open Taxes' }).click()
  await expect(page.getByRole('group', { name: 'Month', exact: true })).toContainText(
    monthName(thisMonth),
  )
  await remit(page, nrs(page), 'NRS-STEP')

  // ⌘K once this month is all remitted to the NRS still opens on what is left elsewhere.
  await openBill(page, bills.bua.id, bills.bua.number)
  const steps = page.getByRole('list', { name: 'Steps' })
  await expect(steps).toContainText(/WHT-CN-\d{4}/)
  // Plan §7 "Bill page": 6 Credit note ("WHT-CN-0001", opens the PDF). Phones show the step
  // circles only, so there the PDF is After payment's Download.
  const opener = isMobile
    ? after.getByRole('button', { name: /^Download/ })
    : steps.getByRole('button', { name: /WHT-CN-\d{4}/ })
  await expect(opener).toBeVisible()
  const pdf = page.waitForEvent('download')
  await opener.click()
  expect((await pdf).suggestedFilename()).toMatch(/^WHT-CN-\d{4}\.pdf$/)
})

test('a payment reversal raised while the sheet is open keeps what was typed', async ({
  signIn,
  fixture,
}) => {
  const { thisMonth, bills } = fixture.taxes
  const page = await signIn('finance')
  await openTaxes(page, `?month=${thisMonth}`)
  const sheet = await openRemit(page, nrs(page))
  await fromWema(page)
  await sheet.getByLabel('NRS receipt reference').fill('NRS-RACE')

  const other = await page.context().newPage()
  await other.setViewportSize(page.viewportSize() ?? { width: 1280, height: 720 })
  await openBill(other, bills.bua.id, bills.bua.number)
  const reverse = await openReverse(other, '₦')
  await reverse.getByLabel('Reason').fill('Paid twice')
  await reverse.getByRole('button', { name: 'Send for approval' }).click()
  await expect(reverse).toBeHidden()

  // The refusal reads the sheet's figure again; wait for that before looking.
  const reread = page.waitForResponse('**/rpc/finance/taxes/remitStart')
  await recordIn(page).click()
  await reread
  await expect(sheet).toContainText('is waiting for approval. Decide it before remitting')
  await expect(recordIn(page)).not.toHaveAttribute('aria-busy', 'true')
  await expect(sheet.getByLabel('NRS receipt reference')).toHaveValue('NRS-RACE')
})

test('two tabs asking to reverse one remittance: the second is told', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('finance')
  const other = await page.context().newPage()
  await other.setViewportSize(page.viewportSize() ?? { width: 1280, height: 720 })
  await openTaxes(page, `?month=${fixture.taxes.lastMonth}`)
  await remit(page, nrs(page), 'NRS-TWICE')
  await openTaxes(page, `?month=${fixture.taxes.lastMonth}`)
  await openTaxes(other, `?month=${fixture.taxes.lastMonth}`)
  const sheets = []
  for (const tab of [page, other]) {
    await remittances(nrs(tab))
      .getByRole('button', { name: /^More actions for the remittance/ })
      .click()
    await tab.getByRole('menuitem', { name: 'Reverse remittance' }).click()
    const s = tab.getByRole('dialog', { name: /^Reverse the/ })
    await s.getByLabel('Reason').fill('Wrong account')
    sheets.push(s)
  }
  await sheets[0]?.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheets[0] as ReturnType<typeof page.getByRole>).toBeHidden()
  await sheets[1]?.getByRole('button', { name: 'Send for approval' }).click()
  const second = other.getByRole('dialog', { name: /^Reverse the/ })
  // The sheet stays open with why (the empty toast region comes first in the page, so look in
  // the sheet itself).
  await expect(second.getByRole('alert')).toContainText(/already waiting for approval/)
})

test('with nothing left, ⌘K says so, the tile says when it was last remitted and Home is clear', async ({
  signIn,
  fixture,
}) => {
  const { thisMonth, lastMonth } = fixture.taxes
  const page = await signIn('finance')
  for (const month of [lastMonth, thisMonth]) {
    await openTaxes(page, `?month=${month}`)
    await remit(page, nrs(page), `NRS-${month}`)
  }
  await remit(page, ogun(page), 'OGIRS-1')
  await expect(remittances(ogun(page))).toContainText('WHT-CN-')

  await page.goto('/finance')
  const tile = page.getByRole('group', { name: 'Taxes due next' })
  await expect(tile).toContainText('Nothing to remit.')
  await expect(tile).toContainText(`Last remitted ${dayText(fixture.today)}`)
  await page.goto('/')
  await expect(page.getByRole('main')).not.toContainText(/Remit .+ WHT/)
  await runCommand(page, 'Record WHT remittance')
  await expect(toastOf(page, 'Nothing is left to remit this month.')).toBeVisible()
  await expect(remitSheet(page)).toHaveCount(0)
  await expect(page).not.toHaveURL(/sheet=/)
})

test('the remittance toast’s Email credit notes counts up to "2 credit notes emailed"', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('finance')
  await openTaxes(page, `?month=${fixture.taxes.thisMonth}`)
  await remit(page, nrs(page), 'NRS-TOAST')
  await expect(toastOf(page, /2 credit notes ready/)).toBeVisible()
  await page
    .getByRole('region', { name: /^Notifications/ })
    .getByRole('button', { name: 'Email credit notes' })
    .click()
  await expect(toastOf(page, '2 credit notes emailed')).toBeVisible({ timeout: 30_000 })
  await expect(remittances(nrs(page))).toContainText('All 2 emailed')
  await expect(remittances(nrs(page)).getByRole('button', { name: /^Email/ })).toHaveCount(0)
})

test('Reverse remittance: ask, cancel, ask again, the owner approves', async ({
  signIn,
  fixture,
}) => {
  const { thisMonth, bills } = fixture.taxes
  const page = await signIn('finance')
  await openTaxes(page, `?month=${thisMonth}`)
  await remit(page, nrs(page), 'NRS-WRONG')
  const row = remittances(nrs(page))
  await row.getByRole('button', { name: 'Email credit notes' }).click()
  await expect(row).toContainText('All 2 emailed', { timeout: 30_000 })

  const openReverseSheet = async () => {
    await row.getByRole('button', { name: /^More actions for the remittance/ }).click()
    await page.getByRole('menuitem', { name: 'Reverse remittance' }).click()
    const sheet = page.getByRole('dialog', { name: /^Reverse the .* remittance\?$/ })
    await expect(sheet).toBeVisible()
    return sheet
  }
  let sheet = await openReverseSheet()
  await expect(sheet).toContainText('Nothing changes until someone else approves.')
  await expect(sheet).toContainText('₦892,000.00 goes back on WHT owed to the NRS')
  await checked(page)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet.getByText(/^Say why in at least/)).toBeVisible()
  await expect(sheet.getByLabel('Reason')).toBeFocused()
  await page.context().setOffline(true)
  await expect(sheet.getByText('You’re offline. Send it', { exact: false })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Send for approval' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await page.context().setOffline(false)
  await sheet.getByRole('button', { name: 'Keep' }).click()
  await expect(sheet).toBeHidden()
  await expect(row.getByRole('button', { name: /^More actions for the remittance/ })).toBeFocused()
  sheet = await openReverseSheet()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  sheet = await openReverseSheet()
  await page.goBack()
  await expect(sheet).toBeHidden()

  const ask = async (reason: string) => {
    const s = await openReverseSheet()
    await s.getByLabel('Reason').fill(reason)
    await s.getByRole('button', { name: 'Send for approval' }).click()
    await expect(s).toBeHidden()
  }
  await ask('Wrong reference')
  await expect(row).toContainText('Reversal waiting for approval')
  await expect(row).toContainText('“Wrong reference”')
  await expect(row.getByRole('button', { name: /^More actions for the remittance/ })).toHaveCount(0)
  await checked(page)
  await row.getByRole('link', { name: 'See the request' }).click()
  await expect(page).toHaveURL(/\/approvals\?.*id=/)
  await expect(page.getByRole('article', { name: /^Reverse/ })).toContainText('Wrong reference')
  await page.goBack()
  await row.getByRole('button', { name: 'Cancel request' }).click()
  await expect(row).not.toContainText('Reversal waiting')
  await expect(row.getByRole('button', { name: /^More actions for the remittance/ })).toBeVisible()

  // An old link to a reversal already waiting is dropped, saying why.
  await ask('Wrong account')
  await row.getByRole('button', { name: 'Show credit notes' }).click()
  const remittanceId = new URL(page.url()).searchParams.get('notes')
  expect(remittanceId).toBeTruthy()
  await openTaxes(page, `?month=${thisMonth}&sheet=reverse&remittance=${remittanceId}`)
  await expect(page.getByRole('dialog', { name: /^Reverse the/ })).toHaveCount(0)
  await expect(
    toastOf(page, 'A reversal of this remittance is already waiting for approval.'),
  ).toBeVisible()
  await expect(page).not.toHaveURL(/sheet=reverse/)

  const owner = await signIn('owner')
  await openTaxes(owner, `?month=${thisMonth}`)
  await expect(remittances(nrs(owner))).toContainText('Reversal waiting for your approval')
  await remittances(nrs(owner)).getByRole('link', { name: 'Review reversal' }).click()
  const request = owner.getByRole('article', { name: /^Reverse/ })
  await expect(request).toContainText('WHT-CN-0001')
  // The request's subject opens Taxes on the month it reverses.
  await request.getByRole('link', { name: `${monthName(thisMonth)} · NRS →` }).click()
  await expect(owner.getByRole('group', { name: 'Month', exact: true })).toContainText(
    monthName(thisMonth),
  )
  await owner.goBack()
  await request.getByRole('button', { name: /^Approve reversal of ₦892,000/ }).click()
  await expect(
    toastOf(
      owner,
      /WHT to the NRS reversed · JE-\d{4} reverses JE-\d{4} · 2 credit notes cancelled/,
    ),
  ).toBeVisible()

  await openTaxes(page, `?month=${thisMonth}`)
  await expect(row).toContainText(`Reversed ${dayText(fixture.today)} by Olumide Bankole`)
  await expect(row).toContainText('“Wrong account”')
  await expect(row).toContainText(/JE-\d{4}/)
  await expect(row.getByRole('button', { name: /^Email/ })).toHaveCount(0)
  await expect(row.getByRole('button', { name: /^More actions for the remittance/ })).toHaveCount(0)
  await expect(nrs(page)).toContainText('₦892,000.00')
  await expect(nrs(page).getByRole('button', { name: 'Record remittance' })).toBeVisible()
  await row.getByRole('button', { name: 'Show credit notes' }).click()
  await expect(notes(nrs(page)).first()).toContainText('Cancelled')
  await expect(
    notes(nrs(page))
      .first()
      .getByRole('button', { name: /^Email/ }),
  ).toHaveCount(0)
  const download = page.waitForEvent('download')
  await notes(nrs(page))
    .first()
    .getByRole('button', { name: /^Download/ })
    .click()
  expect((await download).suggestedFilename()).toContain('cancelled')
  await expect
    .poll(async () => (await allEmails(fixture.taxes.emails.bua)).at(-1)?.subject, {
      timeout: 20_000,
    })
    .toMatch(/cancel/i)
  await checked(page)

  // The payment can be reversed again, and the tax remitted again with new numbers.
  await openBill(page, bills.bua.id, bills.bua.number)
  await paymentRows(page)
    .getByRole('button', { name: /^More actions for the/ })
    .click()
  await expect(page.getByRole('menuitem', { name: 'Reverse payment' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await page.keyboard.press('Escape')
  await expect(payments(page)).not.toContainText('Remitted')
  await openTaxes(page, `?month=${thisMonth}`)
  await remit(page, nrs(page), 'NRS-RIGHT')
  await expect(nrs(page)).toContainText('WHT-CN-0003 to WHT-CN-0004')
})

test('⌘K, the month checklist’s link and the waiting reversal on Month locking', async ({
  signIn,
  fixture,
}) => {
  const { thisMonth, lastMonth } = fixture.taxes
  const page = await signIn('finance')
  await page.goto('/finance')
  await runCommand(page, 'Go to Taxes')
  await expect(page.getByRole('heading', { level: 1, name: 'Taxes' })).toBeVisible()
  await page.goto('/')
  await runCommand(page, 'Record WHT remittance')
  await expect(remitSheet(page)).toContainText(monthName(lastMonth))
  await page.keyboard.press('Escape')
  await expect(remitSheet(page)).toBeHidden()
  await openTaxes(page, `?month=${lastMonth}`)
  // Paid on the month's last day, so the remittance (and its reversal's row) is in that month.
  const paidOn = dueIn(lastMonth, 0)
  const remitting = await openRemit(page, nrs(page))
  await fromWema(page)
  await remitting.getByLabel(/receipt reference/).fill('NRS-LOCK')
  await remitting.getByLabel('Paid on').fill(paidOn)
  await recordIn(page).click()
  await expect(remitting).toBeHidden()

  // A waiting remittance reversal, then the month's checklist.
  await remittances(nrs(page))
    .getByRole('button', { name: /^More actions for the remittance/ })
    .click()
  await page.getByRole('menuitem', { name: 'Reverse remittance' }).click()
  const sheet = page.getByRole('dialog', { name: /^Reverse the/ })
  await sheet.getByLabel('Reason').fill('Wrong reference')
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet).toBeHidden()

  await page.goto(`/finance/accounting/month-locking?entity=${fixture.entities.victoria.id}`)
  await expect(page.getByRole('heading', { name: 'Checklist' })).toBeVisible()
  const main = page.getByRole('main')
  await expect(main).toContainText('WHT ready to remit')
  // Remitted inside the month (its reversal only waits), so nothing is left to remit for it.
  await expect(main).toContainText(`Nothing left to remit for ${monthName(lastMonth)}.`)
  await expect(main).toContainText('WHT payable agrees with payments and remittances.')
  // The waiting reversal of a remittance paid in the month: a note, never a blocker. It posts the
  // day it's approved, so it doesn't change the month.
  await expect(main).toContainText(
    `Reversal of WHT remittance · ${monthName(lastMonth)} · NRS · ref NRS-LOCK · paid ${dayText(paidOn).replace(/ \d{4}$/, '')}. It posts on the day it's approved, not in ${monthName(lastMonth)}.`,
  )
  await expect(
    main.getByRole('link', {
      name: `Reversal of WHT remittance · ${monthName(lastMonth)} · NRS · ref NRS-LOCK`,
    }),
  ).toBeVisible()
  await checked(page)
  await main
    .getByRole('link', { name: /^Open \w+ \d{4} in Taxes$/ })
    .first()
    .click()
  await expect(page).toHaveURL(new RegExp(`/finance/taxes\\?.*month=(${lastMonth}|${thisMonth})`))
  await expect(page.getByRole('heading', { level: 1, name: 'Taxes' })).toBeVisible()
})

test('roles: a viewer reads and downloads; limited members see only what is theirs', async ({
  signIn,
  fixture,
}) => {
  const { thisMonth } = fixture.taxes
  const finance = await signIn('finance')
  await openTaxes(finance, `?month=${thisMonth}`)
  await remit(finance, nrs(finance), 'NRS-ROLES')

  const viewer = await signIn('viewer')
  await openTaxes(viewer, `?month=${thisMonth}`)
  await expect(nrs(viewer)).toContainText('₦892,000.00')
  await expect(viewer.getByRole('button', { name: 'Record remittance' })).toHaveCount(0)
  await expect(viewer.getByRole('button', { name: /^More actions/ })).toHaveCount(0)
  await expect(viewer.getByRole('button', { name: /^Email/ })).toHaveCount(0)
  await nrs(viewer).getByRole('button', { name: 'Show payments' }).click()
  await expect(paymentItems(nrs(viewer))).toHaveCount(2)
  await remittances(nrs(viewer)).getByRole('button', { name: 'Show credit notes' }).click()
  await expect(notes(nrs(viewer))).toHaveCount(2)
  await expect(viewer.getByRole('button', { name: /^Email/ })).toHaveCount(0)
  const download = viewer.waitForEvent('download')
  await notes(nrs(viewer))
    .first()
    .getByRole('button', { name: /^Download/ })
    .click()
  await download
  await viewer.goto(
    `/finance/taxes?month=${thisMonth}&sheet=remit&period=${fixture.entities.victoria.id}~Ogun`,
  )
  await expect(ogun(viewer)).toBeVisible()
  await expect(remitSheet(viewer)).toHaveCount(0)
  await checked(viewer)

  const owner = await signIn('owner')
  await openTaxes(owner, `?month=${thisMonth}`)
  await expect(ogun(owner).getByRole('button', { name: 'Record remittance' })).toBeVisible()
  await expect(
    remittances(nrs(owner)).getByRole('button', { name: /^More actions for the remittance/ }),
  ).toBeVisible()

  const parkview = await signIn('parkviewFinance')
  await openTaxes(parkview, `?month=${thisMonth}`)
  await expect(parkview.getByRole('main')).toContainText('No WHT kept back')
  await expect(parkview.locator('body')).not.toContainText('Victoria Gardens Dev. Ltd')
  await openTaxes(
    parkview,
    `?month=${thisMonth}&entity=${fixture.entities.victoria.id}&sheet=remit&period=${fixture.entities.victoria.id}~Ogun`,
  )
  await expect(parkview.locator('body')).not.toContainText('₦40,000.00')
  await parkview.goto('/')
  await expect(parkview.getByRole('main')).not.toContainText(/Remit .+ WHT/)

  await viewer.getByRole('button', { name: /Search or run a command/ }).click()
  await expect(viewer.getByRole('option', { name: 'Go to Taxes', exact: true })).toBeVisible()
  await expect(viewer.getByRole('option', { name: 'Record WHT remittance' })).toHaveCount(0)
  await viewer.keyboard.press('Escape')

  const project = await signIn('projectFinance')
  await project.goto('/finance')
  await expect(project.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(project.getByRole('link', { name: 'Taxes', exact: true })).toHaveCount(0)
  await expect(project.getByRole('group', { name: 'Taxes due next' })).toHaveCount(0)
  await project.goto('/finance/taxes')
  await expect(project.getByRole('heading', { name: /can.t find that page/ })).toBeVisible()
})
