import {
  checked,
  confirmSend,
  expect,
  line,
  openBill,
  openVoid,
  saveDraft,
  test,
  toastOf,
  typeInvoice,
  voidSheet,
} from '../support/bills'

// A bill's page (Finance slice 8 PR 3): Void before and after approval, a stale edit, a came-back
// bill, Cancel request, the WHT preview for a small business and the invoice download.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test('voiding an approved bill reverses its entry and frees what it billed', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('officer')
  const bill = fixture.bills.approved
  await openBill(page, bill.id, bill.number)
  await checked(page)
  await openVoid(page, bill.number)
  const sheet = voidSheet(page, bill.number)
  await expect(sheet).toContainText(/JE-\d{4} is reversed in the books today/)
  await expect(sheet).toContainText('₦2,107,000.00')
  await expect(sheet).toContainText('What it billed on the PO is free to bill again.')
  await expect(page).toHaveURL(/sheet=void/)
  await checked(page)

  // Back closes the sheet; Keep and Escape do too (focus return: bills-bugs.spec.ts).
  await page.goBack()
  await expect(sheet).toBeHidden()
  await openVoid(page, bill.number)
  await sheet.getByRole('button', { name: 'Keep' }).click()
  await expect(sheet).toBeHidden()
  await openVoid(page, bill.number)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(page).not.toHaveURL(/sheet=void/)

  await openVoid(page, bill.number)
  await sheet.getByRole('button', { name: `Void ${bill.number}` }).click()
  await expect(sheet.getByText('Say why in at least 3 characters')).toBeVisible()
  await expect(sheet.getByLabel('Reason')).toBeFocused()
  await sheet.getByLabel('Reason').fill('Recorded against the wrong PO')
  await sheet.getByRole('button', { name: `Void ${bill.number}` }).click()
  await expect(toastOf(page, `${bill.number} voided`)).toBeVisible()
  await expect(sheet).toBeHidden()

  await expect(page.getByText(/Voided .* by Chidinma Eze/).first()).toBeVisible()
  await expect(page.getByText('“Recorded against the wrong PO”').first()).toBeVisible()
  await expect(page.getByText(/JE-\d{4} reverses its entry/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'More actions' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Lines' })).toContainText('200 bags × ₦9,800.00')
  await checked(page)
})

test('voiding a waiting bill cancels its request; voiding a draft posts nothing', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('officer')
  const waiting = fixture.bills.waiting
  await openBill(page, waiting.id, waiting.number)
  await openVoid(page, waiting.number)
  const sheet = voidSheet(page, waiting.number)
  await expect(sheet).toContainText('Its approval request is cancelled. Nothing was posted.')
  await sheet.getByLabel('Reason').fill('Sent twice')
  await sheet.getByRole('button', { name: `Void ${waiting.number}` }).click()
  await expect(toastOf(page, `${waiting.number} voided`)).toBeVisible()
  await expect(page.getByText('Nothing was posted. What it billed')).toBeVisible()
  await expect(page.getByText(/Waiting for approval by/)).toHaveCount(0)

  const aisha = await signIn('finance')
  await aisha.goto('/approvals')
  await expect(aisha.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(
    aisha.getByRole('link', { name: new RegExp(`Bill ${waiting.number} ·`) }),
  ).toHaveCount(0)

  const draft = fixture.bills.draft
  await openBill(page, draft.id, draft.number)
  await openVoid(page, draft.number)
  await expect(voidSheet(page, draft.number)).toContainText('Nothing was posted.')
  await voidSheet(page, draft.number).getByLabel('Reason').fill('Not ours')
  await voidSheet(page, draft.number)
    .getByRole('button', { name: `Void ${draft.number}` })
    .click()
  await expect(page.getByText(/Voided .* by Chidinma Eze/).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
})

test('a stale edit offers Load their changes, and a stale void keeps the reason', async ({
  signIn,
  fixture,
}) => {
  const draft = fixture.bills.draft
  const first = await signIn('officer')
  // A second tab of the same session.
  const second = await first.context().newPage()
  await openBill(first, draft.id, draft.number)
  await openBill(second, draft.id, draft.number)
  await first.getByRole('button', { name: 'Edit', exact: true }).click()
  await second.getByRole('button', { name: 'Edit', exact: true }).click()

  await typeInvoice(second, { number: 'BUA-INV-THEIRS' })
  await saveDraft(second).click()
  await expect(toastOf(second, /saved as a draft/)).toBeVisible()

  await typeInvoice(first, { number: 'BUA-INV-MINE' })
  await saveDraft(first).click()
  const alert = first.getByRole('alert').filter({ hasText: 'Someone saved this draft' })
  await expect(alert).toBeVisible()
  // What was typed stays until they choose.
  await expect(first.getByLabel('Invoice number')).toHaveValue('BUA-INV-MINE')
  await checked(first)
  await first.getByRole('button', { name: 'Load their changes' }).click()
  await expect(first.getByLabel('Invoice number')).toHaveValue('BUA-INV-THEIRS')
  await expect(alert).toBeHidden()
  await line(first, 1)
    .getByLabel(/^Quantity/)
    .fill('40')
  await typeInvoice(first, { total: '421400' })
  await saveDraft(first).click()
  await expect(toastOf(first, /saved as a draft/)).toBeVisible()
  await expect(first.getByText('BUA-INV-THEIRS').first()).toBeVisible()

  // `second` still holds the old version: the void is refused, the reason stays, and works next.
  await openVoid(second, draft.number)
  await voidSheet(second, draft.number).getByLabel('Reason').fill('Recorded twice')
  await voidSheet(second, draft.number)
    .getByRole('button', { name: `Void ${draft.number}` })
    .click()
  await expect(voidSheet(second, draft.number).getByRole('alert')).toContainText(
    'Someone changed this bill',
  )
  await expect(voidSheet(second, draft.number).getByLabel('Reason')).toHaveValue('Recorded twice')
  await expect(voidSheet(second, draft.number)).toContainText('now shows the latest')
  await voidSheet(second, draft.number)
    .getByRole('button', { name: `Void ${draft.number}` })
    .click()
  await expect(toastOf(second, `${draft.number} voided`)).toBeVisible()
})

test('a came-back bill shows why and is sent again; Cancel request takes it back', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('officer')
  const bill = fixture.bills.cameBack
  await openBill(page, bill.id, bill.number)
  const back = page.getByRole('status').filter({ hasText: 'Rejected by Aisha Bello' })
  await expect(back).toContainText('“The invoice date is wrong”')
  await expect(back).toContainText("Change what's needed, then send it again.")
  await checked(page)

  await page.getByRole('button', { name: 'Send again' }).click()
  await confirmSend(page, 'Date checked with the vendor')
  await expect(page.getByText(/Waiting for approval by/)).toBeVisible()
  await expect(back).toHaveCount(0)

  await page.getByRole('link', { name: 'See the request' }).click()
  await expect(page).toHaveURL(/\/approvals/)
  await expect(page.getByText(new RegExp(`Bill ${bill.number} ·`)).first()).toBeVisible()
  await page.goBack()

  await page.getByRole('button', { name: 'Cancel request' }).click()
  const confirm = page.getByRole('alertdialog')
  if (await confirm.isVisible()) {
    await confirm.getByRole('button', { name: /^Cancel request/ }).click()
  }
  await expect(page.getByRole('button', { name: 'Send for approval' })).toBeVisible()
  await expect(page.getByText('Draft', { exact: true }).first()).toBeVisible()
  await expect(page.getByText(/Waiting for approval by/)).toHaveCount(0)
})

test('the one who made a bill is not asked to approve it, and Aisha sees no Cancel request', async ({
  signIn,
  fixture,
}) => {
  const bill = fixture.bills.waiting
  const officer = await signIn('officer')
  await officer.goto('/approvals')
  await expect(officer.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(officer.getByRole('button', { name: /^Approve ₦26,875,000/ })).toHaveCount(0)

  const aisha = await signIn('finance')
  await openBill(aisha, bill.id, bill.number)
  await expect(aisha.getByRole('button', { name: 'See the request' })).toHaveCount(0)
  await expect(aisha.getByRole('link', { name: 'See the request' })).toBeVisible()
  await expect(aisha.getByRole('button', { name: 'Cancel request' })).toHaveCount(0)
})

test('the WHT preview says about, names the small-business note, and the invoice downloads', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('officer')
  const small = fixture.bills.smallBusiness
  await openBill(page, small.id, small.number)
  await expect(page.getByText('WHT about', { exact: true })).toBeVisible()
  await expect(
    page.getByText(
      "Small business: may be exempt while this month's payments to them stay under ₦2,000,000.00.",
    ),
  ).toBeVisible()
  await expect(page.getByText('WHT is on the amount before VAT.', { exact: false })).toBeVisible()
  await expect(page.getByText('Small business', { exact: true })).toBeVisible()
  await expect(page.getByText('Yes: your accountant decides')).toBeVisible()
  await checked(page)

  const download = page.waitForEvent('download')
  const button = page.getByRole('button', { name: /^Download/ })
  await expect(button).toHaveAccessibleDescription('BAYO-77.pdf')
  await button.click()
  expect((await download).suggestedFilename()).toBe(`${small.number} · BAYO-77.pdf`)
  await expect(page).toHaveURL(new RegExp(`/finance/bills/${small.id}`))
})

test('a bill that fails to load offers Try again; an unknown one says it isn’t here', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('officer')
  const bill = fixture.bills.approved
  let broken = true
  await page.route('**/rpc/finance/bills/get', (route) =>
    broken
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"json":{"code":"INTERNAL_SERVER_ERROR","status":500,"message":"Server error"}}',
        })
      : route.continue(),
  )
  await page.goto(`/finance/bills/${bill.id}`)
  await expect(page.getByRole('alert').filter({ hasText: 'couldn’t load' })).toBeVisible()
  await checked(page)
  broken = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(bill.number) })).toBeVisible()

  await page.goto('/finance/bills/0193f000-0000-7000-8000-000000000000')
  await expect(page.getByText('This bill isn’t here.', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
})
