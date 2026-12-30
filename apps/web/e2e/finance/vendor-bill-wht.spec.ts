import {
  askReversal,
  fromAccount,
  naira,
  openPay,
  payButton,
  paymentRows,
  payments,
  paySheet,
  recordPayment,
  settleBox,
  tile,
} from '../support/bill-payments'
import { checked, dayText, expect, isPhone, openBill, test, toastOf } from '../support/bills'
import { openBooks } from '../support/books'

// Paying a vendor bill with WHT and reversing a payment (Finance slice 9; J-FIN-06 step 3,
// docs/journeys/05-finance.md, and golden step 16), on desktop and at 375 px, on the slice 8
// `bills` world. BILL-0001 is ₦2,107,000.00 (BUA, ₦1,960,000.00 before VAT, supply of goods 2%,
// TIN on file); the Piling bill is overdue; Lagos Roofing Co.'s roofing bill (₦25,000,000.00 +
// VAT, building construction) waits for Aisha, as BILL-0002 does in the seed. Every control off
// the journey is in bill-payments-click.spec.ts.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

test('golden step 16: Aisha approves the roofing bill and pays it, keeping back ₦500,000.00', async ({
  signIn,
  fixture,
}, info) => {
  const bill = fixture.bills.waiting
  const roofer = 'Lagos Roofing Co.'
  const aisha = await signIn('finance')
  await aisha.goto('/approvals')
  await aisha.getByRole('link', { name: new RegExp(`Bill ${bill.number} · ${roofer}`) }).click()
  await aisha
    .getByRole('button', { name: /^Approve ₦26,875,000(\.00)? bill$/ })
    .first()
    .click()
  await expect(
    toastOf(aisha, new RegExp(`${bill.number} approved · JE-\\d{4} posted`)),
  ).toBeVisible()

  // This world's roofer has no TIN yet: WHT doubles, and the sheet says how to fix it.
  await openBill(aisha, bill.id, bill.number)
  let sheet = await openPay(aisha)
  await expect(sheet).toContainText(
    /No TIN: WHT doubled\. Add Lagos Roofing Co\.[’']s TIN to withhold 2%\./,
  )
  await expect(sheet).toContainText('₦1,000,000.00 kept back')
  await expect(payButton(sheet)).toHaveText('Pay ₦25,875,000.00')
  await aisha.keyboard.press('Escape')
  await expect(sheet).toBeHidden()

  // Olumide adds it in Edit vendor, as the seed does.
  const owner = await signIn('owner')
  await owner.goto(`/vendors/${fixture.vendors.roofing}`)
  await owner.getByRole('button', { name: 'Edit vendor' }).click()
  const edit = owner.getByRole('dialog', { name: 'Edit vendor' })
  await edit.getByLabel('TIN').fill('31298845-0001')
  await edit.getByRole('button', { name: 'Save vendor' }).click()
  await expect(toastOf(owner, 'Vendor saved')).toBeVisible()

  // Step 16: WHT 2% on the ₦25,000,000.00 before VAT; ₦26,375,000.00 leaves the bank.
  await openBill(aisha, bill.id, bill.number)
  sheet = await openPay(aisha)
  await expect(sheet).toContainText(
    'WHT 2% · building construction: ₦500,000.00 kept back to the NRS',
  )
  await expect(sheet).not.toContainText('No TIN')
  await expect(payButton(sheet)).toHaveText('Pay ₦26,375,000.00')
  await fromAccount(sheet)
  await checked(aisha)
  await payButton(sheet).click()
  await expect(
    toastOf(aisha, `${bill.number} paid · ₦500,000.00 WHT kept back for the NRS`),
  ).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(aisha.getByText('Paid', { exact: true }).first()).toBeVisible()
  await expect(recordPayment(aisha)).toHaveCount(0)
  await expect(payments(aisha)).toContainText('₦26,375,000.00 from the bank')
  const after = aisha.getByRole('region', { name: 'After payment' })
  await expect(after).toContainText('WHT ₦500,000.00 kept back')
  await expect(after).toContainText('Owed to the NRS by Victoria Gardens Dev. Ltd')
  await checked(aisha)

  // The entry: Dr trade payables ₦26,875,000.00 / Cr the bank and Cr WHT payable to the NRS.
  await payments(aisha)
    .getByRole('link', { name: /^JE-\d{4}$/ })
    .first()
    .click()
  await expect(aisha.getByRole('heading', { level: 1, name: /^JE-\d{4} · / })).toBeVisible()
  const phone = isPhone(info)
  const lines = phone
    ? aisha.getByRole('list', { name: 'Lines' }).getByRole('listitem')
    : aisha.getByRole('table', { name: /^Lines of JE-/ }).getByRole('row')
  const entryLine = (code: RegExp) => lines.filter({ has: aisha.getByRole('link', { name: code }) })
  const expected: [RegExp, 'Debit' | 'Credit', string][] = [
    [/^2100\b/, 'Debit', '₦26,875,000.00'],
    [/^2310\b/, 'Credit', '₦500,000.00'],
    [/^1100-\d+\b/, 'Credit', '₦26,375,000.00'],
  ]
  for (const [code, side, money] of expected) {
    const row = entryLine(code)
    await expect(row).toHaveCount(1)
    if (phone) {
      await expect(row).toContainText(money)
      await expect(row).toContainText(side)
    } else {
      // # · Account · Debit · Credit
      await expect(row.getByRole('cell').nth(side === 'Debit' ? 2 : 3)).toHaveText(money)
      await expect(row.getByRole('cell').nth(side === 'Debit' ? 3 : 2)).toHaveText('')
    }
  }
  await checked(aisha)
})

test('part, then the rest; Payments and the overview move; one reversed by someone else', async ({
  signIn,
  fixture,
}, info) => {
  const bill = fixture.bills.approved
  const overdue = Number(fixture.bills.overdue.total)
  const officer = await signIn('officer')
  const overview = `/finance?entity=${fixture.entities.victoria.id}`
  await officer.goto(overview)
  await expect(tile(officer, 'You owe')).toContainText(naira(2_107_000 + overdue))
  await expect(tile(officer, 'Spent this month')).toContainText('Nothing paid on bills this month.')

  // Part: the WHT preview follows the amount.
  await openBill(officer, bill.id, bill.number)
  let sheet = await openPay(officer)
  await expect(sheet).toContainText('Left to pay ₦2,107,000.00')
  await expect(sheet).toContainText('WHT 2% · supply of goods: ₦39,200.00 kept back to the NRS')
  await expect(payButton(sheet)).toHaveText('Pay ₦2,067,800.00')
  await settleBox(sheet).fill('1000000')
  await expect(sheet).toContainText('₦18,604.65 kept back')
  await expect(payButton(sheet)).toHaveText('Pay ₦981,395.35')
  if (!isPhone(info)) await expect(sheet).toContainText('Pay ₦981,395.35 from the bank')
  await expect(sheet).toContainText("Rules aren't confirmed by an accountant yet.")
  await fromAccount(sheet)
  await sheet.getByLabel('Reference (optional)').fill('FT-PART-1')
  await checked(officer)
  await payButton(sheet).click()
  await expect(toastOf(officer, `${bill.number} part paid · ₦1,107,000.00 left`)).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(officer.getByText(/^Part paid/).first()).toBeVisible()
  await expect(paymentRows(officer)).toHaveCount(1)

  await officer.goto('/finance/bills')
  await expect(officer.getByText('₦1.11m left').first()).toBeVisible()

  // The rest.
  await openBill(officer, bill.id, bill.number)
  sheet = await openPay(officer)
  await expect(settleBox(sheet)).toHaveValue(/1,?107,?000/)
  await expect(sheet).toContainText('₦20,595.35 kept back')
  await expect(payButton(sheet)).toHaveText('Pay ₦1,086,404.65')
  await fromAccount(sheet)
  await sheet.getByLabel('Reference (optional)').fill('FT-REST-2')
  await payButton(sheet).click()
  await expect(
    toastOf(officer, `${bill.number} paid · ₦20,595.35 WHT kept back for the NRS`),
  ).toBeVisible()
  await expect(officer.getByText('Paid', { exact: true }).first()).toBeVisible()
  await expect(recordPayment(officer)).toHaveCount(0)
  await expect(paymentRows(officer)).toHaveCount(2)
  await expect(payments(officer)).toContainText('₦981,395.35 from the bank')
  await expect(payments(officer)).toContainText('₦1,086,404.65 from the bank')
  const after = officer.getByRole('region', { name: 'After payment' })
  await expect(after).toContainText('WHT ₦39,200.00 kept back')
  await expect(after).toContainText('Owed to the NRS by Victoria Gardens Dev. Ltd')
  await checked(officer)

  await officer.goto(overview)
  await expect(tile(officer, 'You owe')).toContainText(naira(overdue))
  await expect(tile(officer, 'You owe')).not.toContainText(naira(2_107_000 + overdue))
  await expect(tile(officer, 'Spent this month')).toContainText('₦2,067,800.00')
  await expect(tile(officer, 'Spent this month')).toContainText('2 payments')
  await expect(tile(officer, 'Spent this month')).toContainText('WHT kept back')

  // Ask to reverse the second payment; the asker can't approve it.
  await openBill(officer, bill.id, bill.number)
  await askReversal(officer, 'FT-REST-2', 'Paid twice')
  await expect(toastOf(officer, /for approval/)).toBeVisible()
  await expect(payments(officer)).toContainText('Reversal waiting for approval')
  await expect(payments(officer)).toContainText('Asked by Chidinma Eze · “Paid twice”')
  // It still counts until someone approves.
  await expect(officer.getByText('Paid', { exact: true }).first()).toBeVisible()
  await checked(officer)
  await payments(officer).getByRole('link', { name: 'See the request' }).click()
  await expect(officer.getByText('This is your own request.')).toBeVisible()
  await expect(officer.getByRole('button', { name: /^Approve reversal/ })).toHaveCount(0)

  const aisha = await signIn('finance')
  await openBill(aisha, bill.id, bill.number)
  await expect(payments(aisha)).toContainText('Reversal waiting for your approval')
  await payments(aisha).getByRole('link', { name: 'Review reversal' }).click()
  await expect(aisha.getByText('Paid twice').first()).toBeVisible()
  await checked(aisha)
  await aisha
    .getByRole('button', { name: /^Approve reversal/ })
    .first()
    .click()
  await expect(
    toastOf(aisha, new RegExp(`Payment on ${bill.number} reversed · JE-\\d{4} reverses JE-\\d{4}`)),
  ).toBeVisible()

  await openBill(aisha, bill.id, bill.number)
  await expect(aisha.getByText(/^Part paid/).first()).toBeVisible()
  await expect(payments(aisha)).toContainText(
    new RegExp(`Reversed ${dayText(fixture.today)} by Aisha Bello · “Paid twice” · JE-\\d{4}`),
  )
  await expect(recordPayment(aisha)).toBeVisible()
  await expect(aisha.getByText('Payment reversed by Aisha Bello', { exact: true })).toBeVisible()
  await expect(aisha.getByRole('region', { name: 'After payment' })).toContainText('₦18,604.65')
  await checked(aisha)
  await aisha.goto(overview)
  await expect(tile(aisha, 'You owe')).toContainText(naira(1_107_000 + overdue))
  await expect(tile(aisha, 'Spent this month')).toContainText('₦981,395.35')
})

test('a rejected reversal leaves the payment; its recorder can’t approve it', async ({
  signIn,
  fixture,
}) => {
  const bill = fixture.bills.approved
  // Aisha records, the officer asks: neither may approve, the owner rejects.
  const aisha = await signIn('finance')
  await openBill(aisha, bill.id, bill.number)
  const sheet = await openPay(aisha)
  await fromAccount(sheet)
  await payButton(sheet).click()
  await expect(sheet).toBeHidden()

  const officer = await signIn('officer')
  await openBill(officer, bill.id, bill.number)
  await askReversal(officer, 'settled', 'Sent to the wrong account')

  await openBill(aisha, bill.id, bill.number)
  await expect(payments(aisha)).not.toContainText('Reversal waiting for your approval')
  await payments(aisha).getByRole('link', { name: 'See the request' }).click()
  await expect(
    aisha.getByText('You recorded this payment, so someone else approves its reversal.').first(),
  ).toBeVisible()
  await expect(aisha.getByRole('button', { name: /^Approve reversal/ })).toHaveCount(0)

  const owner = await signIn('owner')
  await owner.goto('/approvals')
  await owner
    .getByRole('link', { name: new RegExp(`payment on ${bill.number}`) })
    .first()
    .click()
  await owner.getByRole('button', { name: 'Reject', exact: true }).click()
  await owner.getByLabel(/^Comment/).fill('The bank shows it arrived')
  await owner.getByRole('button', { name: 'Reject', exact: true }).click()
  await expect(toastOf(owner, /rejected/i)).toBeVisible()

  await openBill(officer, bill.id, bill.number)
  await expect(officer.getByText('Paid', { exact: true }).first()).toBeVisible()
  await expect(payments(officer)).not.toContainText('Reversal waiting')
  await expect(payments(officer)).not.toContainText('Reversed ')
  await expect(
    officer.getByText('Payment reversal rejected by Olumide Bankole', { exact: true }),
  ).toBeVisible()
  // It can be asked again.
  await expect(paymentRows(officer).getByRole('button', { name: /^More actions/ })).toBeVisible()
  await checked(officer)
})

test('Finance Home’s Bills to pay opens Record payment on the bill', async ({
  signIn,
  fixture,
}) => {
  const bill = fixture.bills.overdue
  const aisha = await signIn('finance')
  await aisha.goto('/')
  const row = aisha.getByRole('listitem').filter({ hasText: `Pay ${bill.number} ·` })
  await expect(row).toContainText('5 days overdue')
  await expect(row).toContainText(naira(bill.total))
  await expect(
    aisha.getByRole('listitem').filter({ hasText: `Pay ${fixture.bills.approved.number} ·` }),
  ).toContainText('Due ')
  await checked(aisha)
  await row.getByRole('link').first().click()
  const sheet = paySheet(aisha)
  await expect(sheet).toContainText(`${bill.number} · ${bill.invoice}`)
  await expect(aisha).toHaveURL(new RegExp(`/finance/bills/${bill.id}\\?.*sheet=pay`))
  await expect(settleBox(sheet)).toBeVisible()
  await fromAccount(sheet)
  await payButton(sheet).click()
  await expect(toastOf(aisha, `${bill.number} paid ·`)).toBeVisible()
  await aisha.goto('/')
  await expect(
    aisha.getByRole('listitem').filter({ hasText: `Pay ${fixture.bills.approved.number} ·` }),
  ).toBeVisible()
  await expect(row).toHaveCount(0)
})

test('⌘K Record bill payment: pick a bill, or pay the one that’s open', async ({
  signIn,
  fixture,
}) => {
  const bill = fixture.bills.approved
  const page = await signIn('officer')
  const palette = async () => {
    await page.getByRole('button', { name: /Search or run a command/ }).click()
    await page.getByRole('dialog').getByRole('combobox').fill('record payment')
  }
  await page.goto('/finance')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await palette()
  await page.getByRole('option', { name: /Record bill payment/ }).click()
  await expect(page).toHaveURL(/\/finance\/bills\?.*pick=pay/)
  await expect(page.getByText('Pick a bill to pay.')).toBeVisible()
  await checked(page)
  await page
    .getByRole('link', { name: new RegExp(bill.number) })
    .first()
    .click()
  await expect(paySheet(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(paySheet(page)).toBeHidden()
  await expect(page).not.toHaveURL(/sheet=pay/)

  await openBill(page, bill.id, bill.number)
  await palette()
  await page.getByRole('option', { name: /^Record payment/ }).click()
  await expect(paySheet(page)).toBeVisible()
  await expect(page).toHaveURL(/sheet=pay/)
})

test('a small paying company and a vendor’s declaration date', async ({ signIn, fixture }) => {
  const bill = fixture.bills.approved
  const aisha = await signIn('finance')
  await openBooks(aisha, fixture.entities.victoria.name)
  const small = aisha.getByRole('switch', { name: 'Small company for WHT' })
  await expect(small).not.toBeChecked()
  await expect(aisha.getByText(/Your accountant confirms each year/)).toBeVisible()
  await small.click()
  await checked(aisha)
  await aisha.getByRole('button', { name: 'Save', exact: false }).first().click()
  await expect(toastOf(aisha, /saved/i)).toBeVisible()
  await aisha.reload()
  await expect(small).toBeChecked()

  await openBill(aisha, bill.id, bill.number)
  const sheet = await openPay(aisha)
  await expect(sheet).toContainText('No WHT on this payment')
  await expect(sheet).toContainText('Victoria Gardens Dev. Ltd is a small company')
  await expect(payButton(sheet)).toHaveText('Pay ₦2,107,000.00')
  await checked(aisha)

  const officer = await signIn('officer')
  await officer.goto(`/vendors/${fixture.vendors.bua}`)
  const card = officer.getByRole('region', { name: 'Tax details' })
  await expect(card).toContainText('Declared a small companyNo')
  await card.getByRole('button', { name: 'Edit tax details' }).click()
  const tax = officer.getByRole('dialog', { name: 'Tax details' })
  await tax.getByRole('switch', { name: /Declared a small company/ }).click()
  const day = tax.getByLabel('Declared on')
  await expect(day).toBeFocused()
  await expect(tax).toContainText('From 1 Jan 2027, no WHT on payments to them')
  await tax.getByRole('button', { name: 'Save tax details' }).click()
  await expect(tax.getByText('Add the day they declared themselves a small company.')).toBeVisible()
  await day.fill('2099-01-01')
  await tax.getByRole('button', { name: 'Save tax details' }).click()
  await expect(tax.getByText('Pick today or an earlier date.')).toBeVisible()
  await day.fill(fixture.today)
  await checked(officer)
  await tax.getByRole('button', { name: 'Save tax details' }).click()
  await expect(toastOf(officer, 'Tax details saved')).toBeVisible()
  await expect(card).toContainText(`On ${dayText(fixture.today)}`)
  await checked(officer)
})
