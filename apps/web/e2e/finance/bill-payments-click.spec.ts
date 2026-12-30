import {
  askReversal,
  fromAccount,
  openPay,
  openReverse,
  payBill,
  payButton,
  paymentRows,
  payments,
  paySheet,
  recordPayment,
  reverseSheet,
  settleBox,
} from '../support/bill-payments'
import {
  checked,
  expect,
  openBill,
  openVoid,
  plusDays,
  test,
  toastOf,
  voidSheet,
} from '../support/bills'

// Every control on Record payment and Reverse payment (Finance slice 9), with the refusals:
// bad amounts and days, offline, a failed load, a stale bill, a waiting void.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

const serverError = {
  status: 500,
  contentType: 'application/json',
  body: '{"json":{"code":"INTERNAL_SERVER_ERROR","status":500,"message":"Server error"}}',
}

test('the pay sheet: amounts, days, accounts, Pay all, note, closing and offline', async ({
  signIn,
  fixture,
}) => {
  const bill = fixture.bills.approved
  const page = await signIn('officer')
  await openBill(page, bill.id, bill.number)
  const sheet = await openPay(page)
  const amount = settleBox(sheet)
  const pay = payButton(sheet)
  await expect(page).toHaveURL(/sheet=pay/)
  await expect(sheet.getByRole('button', { name: /^Pay all/ })).toHaveCount(0)

  // Both NGN accounts and none used on this device yet: none is chosen, and Pay says so.
  const select = sheet.getByLabel('From account')
  await expect(select.locator('option')).toHaveCount(3)
  await expect(select.locator('option:checked')).toHaveText('Choose an account')
  await expect(pay).toBeEnabled()
  await pay.click()
  await expect(sheet.getByText('Pick the account it was paid from.')).toBeVisible()
  await expect(select).toBeFocused()
  await fromAccount(sheet, '4321')
  await expect(sheet.getByText('Pick the account it was paid from.')).toHaveCount(0)
  // At or below zero in the books: said, not blocked.
  await expect(sheet.getByText(/^The books show Access .+ at ₦0\.00\.$/)).toBeVisible()

  await amount.fill('3000000')
  await expect(
    sheet.getByText(`Only ₦2,107,000.00 is left to pay on ${bill.number}.`),
  ).toBeVisible()
  await expect(pay).toBeDisabled()
  await amount.fill('0')
  await amount.blur()
  await expect(sheet.getByText('Enter an amount above 0.')).toBeVisible()
  await expect(sheet).toContainText('Enter an amount to see the WHT kept back.')
  await expect(pay).toBeDisabled()
  await amount.fill('')
  await amount.pressSequentially('abc-5')
  await expect(amount).not.toHaveValue(/[a-z-]/)
  await sheet.getByRole('button', { name: /^Pay all ₦2,107,000\.00/ }).click()
  await expect(amount).toHaveValue(/2,?107,?000/)
  await expect(pay).toHaveText('Pay ₦2,067,800.00')

  const day = sheet.getByLabel('Paid on')
  await expect(day).toHaveAttribute('max', fixture.today)
  await day.fill(plusDays(fixture.today, 1))
  // The server's words for a day after today, said under Paid on as it's picked.
  await expect(sheet.getByText('Enter a date on or before today.')).toBeVisible()
  await expect(sheet).toContainText('Fix the date to see the WHT kept back.')
  await expect(pay).toBeDisabled()
  await day.fill(plusDays(fixture.today, -1))
  await expect(sheet.getByText(new RegExp(`when ${bill.number} was booked`))).toBeVisible()
  await day.fill(fixture.today)
  await expect(pay).toBeEnabled()

  await sheet.getByRole('button', { name: 'Add a note' }).click()
  await expect(sheet.getByLabel('Note (optional)')).toBeFocused()
  await sheet.getByLabel('Note (optional)').fill('Paid from the site account')
  await checked(page)

  // Offline: Pay is off and says why; what was typed stays.
  await page.context().setOffline(true)
  await expect(sheet.getByText('You’re offline. Pay when you’re back online')).toBeVisible()
  await expect(pay).toBeDisabled()
  await page.context().setOffline(false)
  await expect(pay).toBeEnabled()

  // Cancel, Escape and Back each ask before losing what was typed.
  const discard = page.getByRole('alertdialog')
  for (const leave of [
    () => sheet.getByRole('button', { name: 'Cancel', exact: true }).click(),
    () => page.keyboard.press('Escape'),
  ]) {
    await leave()
    await expect(discard).toBeVisible()
    await discard.getByRole('button', { name: 'Keep editing' }).click()
    await expect(discard).toBeHidden()
    await expect(sheet.getByLabel('Note (optional)')).toHaveValue('Paid from the site account')
  }
  await sheet.getByRole('button', { name: 'Cancel', exact: true }).click()
  await discard.getByRole('button', { name: /Discard/ }).click()
  await expect(sheet).toBeHidden()
  await expect(page).not.toHaveURL(/sheet=pay/)
  await expect(recordPayment(page)).toBeFocused()

  // Untouched, it just closes; Back closes it too.
  await openPay(page)
  await page.goBack()
  await expect(sheet).toBeHidden()
  await openPay(page)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(payments(page)).toHaveCount(0)
})

test('failed loads offer Try again, a failed Pay keeps what was typed, and pays once', async ({
  signIn,
  fixture,
}) => {
  const bill = fixture.bills.approved
  const page = await signIn('officer')
  const broken = { payStart: true, payPreview: true, pay: true }
  for (const key of Object.keys(broken) as (keyof typeof broken)[]) {
    await page.route(`**/rpc/finance/bills/${key}`, (route) =>
      broken[key] ? route.fulfill(serverError) : route.fallback(),
    )
  }
  await openBill(page, bill.id, bill.number)
  await recordPayment(page).click()
  const sheet = paySheet(page)
  await expect(sheet.getByText('This payment couldn’t open.', { exact: false })).toBeVisible()
  broken.payStart = false
  await sheet.getByRole('button', { name: 'Try again' }).click()
  await expect(sheet.getByText('WHT couldn’t be worked out.', { exact: false })).toBeVisible()
  await expect(payButton(sheet)).toBeDisabled()
  broken.payPreview = false
  await sheet.getByRole('button', { name: 'Try again' }).click()
  await expect(payButton(sheet)).toHaveText('Pay ₦2,067,800.00')

  await fromAccount(sheet)
  await sheet.getByLabel('Reference (optional)').fill('FT-ONCE')
  await payButton(sheet).click()
  await expect(sheet.getByRole('alert')).toBeVisible()
  await expect(sheet.getByLabel('Reference (optional)')).toHaveValue('FT-ONCE')
  broken.pay = false
  await payButton(sheet).dblclick()
  await expect(sheet).toBeHidden()
  await expect(paymentRows(page)).toHaveCount(1)
})

test('a bill that moved on: the sheet says so and shows the latest', async ({
  signIn,
  fixture,
}) => {
  const bill = fixture.bills.approved
  const first = await signIn('officer')
  const second = await first.context().newPage()
  await second.setViewportSize(first.viewportSize() ?? { width: 1280, height: 720 })
  await openBill(second, bill.id, bill.number)
  const stale = await openPay(second)
  await fromAccount(stale)
  await expect(payButton(stale)).toHaveText('Pay ₦2,067,800.00')

  await payBill(first, bill, '1000000')

  await payButton(stale).click()
  await expect(
    stale.getByText('The bill changed since this opened.', { exact: false }),
  ).toBeVisible()
  // The amount was never touched, so it follows what is left now.
  await expect(settleBox(stale)).toHaveValue(/1,?107,?000/)
  await expect(payButton(stale)).toHaveText('Pay ₦1,086,404.65')
  await payButton(stale).click()
  await expect(stale).toBeHidden()
  await expect(paymentRows(second)).toHaveCount(2)

  // Paid: an old ?sheet=pay link is dropped, saying why.
  await second.goto(`/finance/bills/${bill.id}?sheet=pay`)
  await expect(toastOf(second, `${bill.number} is paid in full.`)).toBeVisible()
  await expect(second).not.toHaveURL(/sheet=pay/)
  await expect(paySheet(second)).toHaveCount(0)
})

test('a waiting void turns Record payment off, saying why', async ({ signIn, fixture }) => {
  const bill = fixture.bills.approved
  const page = await signIn('officer')
  await openBill(page, bill.id, bill.number)
  await openVoid(page, bill.number)
  await voidSheet(page, bill.number).getByLabel('Reason').fill('Wrong PO')
  await voidSheet(page, bill.number).getByRole('button', { name: 'Send for approval' }).click()
  await expect(voidSheet(page, bill.number)).toBeHidden()
  await expect(recordPayment(page)).toBeDisabled()
  // Said once, in the void banner, which the button points at.
  await expect(recordPayment(page)).toHaveAccessibleDescription(/Void waiting for approval/)
  await page.goto(`/finance/bills/${bill.id}?sheet=pay`)
  await expect(toastOf(page, 'is waiting for approval')).toBeVisible()
  await expect(paySheet(page)).toHaveCount(0)
  await checked(page)
})

test('the reverse sheet: Keep, the reason, offline, See the request and Cancel request', async ({
  signIn,
  fixture,
}) => {
  const bill = fixture.bills.approved
  const page = await signIn('officer')
  await payBill(page, bill)
  const sheet = await openReverse(page, 'settled')
  await expect(page).toHaveURL(/sheet=reverse&payment=/)
  await expect(sheet).toContainText(
    /Nothing changes until someone else approves\. Then ₦2,107,000\.00 goes back on what you owe BUA Distributors Ltd, ₦39,200\.00 WHT comes off what is owed to the NRS, and JE-\d{4} is reversed on that date\./,
  )
  await expect(sheet).toContainText('₦2,067,800.00 from the bank')
  await checked(page)
  await sheet.getByRole('button', { name: 'Keep' }).click()
  await expect(sheet).toBeHidden()
  await expect(page).not.toHaveURL(/sheet=reverse/)
  await openReverse(page, 'settled')
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await openReverse(page, 'settled')
  await page.goBack()
  await expect(sheet).toBeHidden()

  await openReverse(page, 'settled')
  const send = sheet.getByRole('button', { name: 'Send for approval' })
  await send.click()
  await expect(sheet.getByText('Say why in at least 3 characters, e.g. Paid twice.')).toBeVisible()
  await expect(sheet.getByLabel('Reason')).toBeFocused()
  await sheet.getByLabel('Reason').fill('Paid twice')
  await page.context().setOffline(true)
  await expect(sheet.getByText('You’re offline. Send it when you’re back online.')).toBeVisible()
  await expect(send).toBeDisabled()
  await page.context().setOffline(false)

  let broken = true
  await page.route('**/rpc/finance/bills/reversePayment', (route) =>
    broken ? route.fulfill(serverError) : route.fallback(),
  )
  await send.click()
  await expect(sheet.getByRole('alert')).toBeVisible()
  await expect(sheet.getByLabel('Reason')).toHaveValue('Paid twice')
  broken = false
  await send.click()
  await expect(sheet).toBeHidden()

  // Waiting: no second reversal, and an old link to the sheet is dropped.
  await expect(paymentRows(page).getByRole('button', { name: /^More actions/ })).toHaveCount(0)
  const url = new URL(page.url())
  await payments(page).getByRole('link', { name: 'See the request' }).click()
  await expect(page).toHaveURL(/\/approvals/)
  await expect(page.getByText('This is your own request.')).toBeVisible()
  await page.goto(`${url.pathname}?sheet=reverse&payment=0193f000-0000-7000-8000-000000000000`)
  await expect(page).not.toHaveURL(/sheet=reverse/)
  await expect(reverseSheet(page)).toHaveCount(0)

  await payments(page).getByRole('button', { name: 'Cancel request' }).click()
  await expect(payments(page)).not.toContainText('Reversal waiting')
  await expect(
    page.getByText('Payment reversal request cancelled by Chidinma Eze', { exact: true }),
  ).toBeVisible()
  // Back to the payment's ⋯, which returns with the request gone.
  await expect(page.locator(':focus')).toHaveAttribute(
    'aria-label',
    /^More actions for the .+ payment$/,
  )
  await askReversal(page, 'settled', 'Paid twice, again')
  await expect(payments(page)).toContainText('Reversal waiting for approval')
})

test('a viewer reads the payments and can’t pay or reverse', async ({ signIn, fixture }) => {
  const bill = fixture.bills.approved
  await payBill(await signIn('officer'), bill, '1000000')
  const viewer = await signIn('viewer')
  await openBill(viewer, bill.id, bill.number)
  await expect(payments(viewer)).toContainText('₦981,395.35 from the bank')
  await expect(recordPayment(viewer)).toHaveCount(0)
  await expect(viewer.getByRole('button', { name: /^More actions/ })).toHaveCount(0)
  await viewer.goto(`/finance/bills/${bill.id}?sheet=pay`)
  await expect(viewer.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(paySheet(viewer)).toHaveCount(0)
})
