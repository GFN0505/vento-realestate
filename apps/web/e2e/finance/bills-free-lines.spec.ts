import {
  attachInvoice,
  checked,
  confirmSend,
  expect,
  line,
  newBill,
  openBill,
  pickVendor,
  saveDraft,
  sendButton,
  test,
  toastOf,
  typeInvoice,
} from '../support/bills'

// Free lines on New bill and a draft's Edit (Finance slice 8 rules 6 and 7): project cost,
// account and old-books lines, No VAT with its reason, Add line and remove.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const PROJECT = 'Victoria Gardens Phase 2'

test('a project cost and an account line save, reopen as typed and go for approval', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('officer')
  await newBill(page, fixture.entities.victoria.id)
  await pickVendor(page, 'Lagos Roofing Co.')
  await page.getByRole('button', { name: 'Add lines without a PO' }).click()

  const cost = line(page, 1)
  await expect(cost.getByLabel('Phase')).toBeDisabled()
  await expect(cost.getByLabel('WHT category')).toHaveValue('building_construction')
  // One line can't be removed: a bill has at least one.
  await expect(cost.getByRole('button', { name: /^Remove / })).toHaveCount(0)

  // Empty: each field says what is missing.
  await typeInvoice(page, { number: 'LRC-200', date: fixture.today, total: '1000' })
  await saveDraft(page).click()
  await expect(cost.locator('[aria-invalid="true"]').first()).toBeFocused()
  await checked(page)

  await cost.getByLabel('Project', { exact: true }).selectOption({ label: PROJECT })
  await cost.getByLabel('Phase').selectOption({ label: 'Roofing' })
  await cost.getByLabel("What it's for").fill('Roof trusses, Block C')
  await cost.getByLabel('Amount before VAT').fill('2000000')
  await cost.getByLabel('What it is').selectOption('wip_infrastructure')

  await page.getByRole('button', { name: 'Add line' }).click()
  await page.getByRole('menuitem', { name: 'Account', exact: true }).click()
  const acc = line(page, 2)
  const account = acc.getByLabel('Account', { exact: true })
  await expect(account).toBeEnabled()
  // Banks, control, tax, equity and income accounts aren't offered.
  const offered = await account.locator('option').allTextContents()
  expect(offered.some((o) => o.startsWith('1240 '))).toBe(true)
  expect(offered.filter((o) => /^(1100|1200|2100|2120|3010|4)\d*[- ]/.test(o))).toEqual([])
  const prepayments = offered.find((o) => o.startsWith('1240 ')) ?? ''
  await account.selectOption({ label: prepayments })
  await acc.getByLabel("What it's for").fill('Scaffold insurance')
  await acc.getByLabel('Amount before VAT').fill('100000')

  // VAT is the rule's rate or none, and none needs a reason for a registered vendor.
  const vat = acc.getByLabel('VAT', { exact: true })
  if (await vat.count()) {
    await vat.selectOption('none')
    await saveDraft(page).click()
    await expect(acc.getByText('Say why there is no VAT on this line.')).toBeVisible()
    await expect(acc.getByLabel('Why no VAT?')).toBeFocused()
    await acc.getByLabel('Why no VAT?').fill('Exempt supply')
    await typeInvoice(page, { total: '2250000' })
  } else {
    await typeInvoice(page, { total: '2100000' })
  }
  await expect(page.getByText('Matches', { exact: true })).toBeVisible()

  // A third line comes and goes.
  await page.getByRole('button', { name: 'Add line' }).click()
  await page.getByRole('menuitem', { name: 'Project cost' }).click()
  await expect(line(page, 3)).toBeVisible()
  await line(page, 3)
    .getByRole('button', { name: /^Remove / })
    .click()
  await expect(line(page, 3)).toHaveCount(0)

  await attachInvoice(page)
  await checked(page)
  await saveDraft(page).click()
  await expect(toastOf(page, /saved as a draft/)).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'Lines' })).toBeVisible()
  await expect(page.getByText('Project cost: infrastructure')).toBeVisible()
  await expect(page.getByText(`${prepayments}`, { exact: false }).first()).toBeVisible()
  await checked(page)

  // Edit shows what was saved, keeps the file, and leaving untouched asks nothing.
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: /^Edit BILL-\d{4}$/ })).toBeVisible()
  await expect(line(page, 1).getByLabel("What it's for")).toHaveValue('Roof trusses, Block C')
  await expect(line(page, 1).getByLabel('Phase')).toHaveValue(/[0-9a-f-]{36}/)
  await expect(line(page, 2).getByLabel('Account', { exact: true })).toHaveValue(/[0-9a-f-]{36}/)
  await expect(page.getByText('BUA-invoice.pdf')).toBeVisible()
  await expect(sendButton(page)).toBeEnabled()
  await page.goBack()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)

  await page.getByRole('button', { name: 'Send for approval' }).click()
  await confirmSend(page)
  await expect(page.getByText(/Waiting for approval by/)).toBeVisible()
})

test('an invoice from the old books clears accrued expenses with no VAT', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('officer')
  await newBill(page, fixture.entities.victoria.id, `&vendor=${fixture.vendors.steel}`)
  await page.getByRole('button', { name: 'Add lines without a PO' }).click()
  await page.getByRole('button', { name: 'Add line' }).click()
  await page.getByRole('menuitem', { name: 'Invoice from the old books' }).click()
  const old = line(page, 2)
  // The company's 2110 over every contact (0080): ₦3,000,000 from the openings with no vendor,
  // plus ₦450,000 against African Steel; no draft or waiting bill holds any of it.
  await expect(old).toContainText('₦3,450,000.00 on accrued expenses')
  await expect(old).toContainText("No VAT: it was in the old books' figure.")
  await old.getByLabel('Amount before VAT').fill('450000')
  await line(page, 1)
    .getByRole('button', { name: /^Remove / })
    .click()
  // Only one old-books line is offered.
  await page.getByRole('button', { name: 'Add line' }).click()
  await expect(page.getByRole('menuitem', { name: 'Invoice from the old books' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Add line' })).toBeFocused()

  await typeInvoice(page, { number: 'ASM-OLD-9', date: fixture.today, total: '450000' })
  await expect(page.getByText('Matches', { exact: true })).toBeVisible()
  await attachInvoice(page)
  await checked(page)
  await saveDraft(page).click()
  await expect(toastOf(page, /saved as a draft/)).toBeVisible()
  await expect(page.getByText('Invoice from the old books · clears accrued expenses')).toBeVisible()
  await expect(page.getByText('No VAT').first()).toBeVisible()
})

test('a removed PO line comes back from Add line', async ({ signIn, fixture }) => {
  const page = await signIn('officer')
  await newBill(page, fixture.entities.victoria.id, `&po=${fixture.billingPo.id}`)
  await page.getByRole('button', { name: 'Add line' }).click()
  await page.getByRole('menuitem', { name: 'Project cost' }).click()
  // The PO's project is already picked on a free line beside its goods.
  await expect(line(page, 2).getByLabel('Project', { exact: true })).not.toHaveValue('')
  await line(page, 1)
    .getByRole('button', { name: /^Remove / })
    .click()
  await page.getByRole('button', { name: 'Add line' }).click()
  await page.getByRole('menuitem', { name: /Cement/ }).click()
  await expect(line(page, 2).getByLabel(/^Quantity/)).toHaveValue('2000')
  await expect(line(page, 2).getByLabel('Rate')).toHaveValue('9,800.00')
})

test('a draft with no invoice says why it can’t be sent, then takes one in Edit', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('officer')
  const draft = fixture.bills.draft
  await openBill(page, draft.id, draft.number)
  const send = page.getByRole('button', { name: 'Send for approval' })
  await expect(send).toBeDisabled()
  await expect(send).toHaveAccessibleDescription(/Attach the invoice/)
  await checked(page)

  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(line(page, 1).getByLabel(/^Quantity/)).toHaveValue('50')
  // The draft's own 50 bags count as available to it.
  await expect(line(page, 1)).toContainText('available 150')
  await attachInvoice(page)
  await sendButton(page).click()
  await confirmSend(page)
  await expect(page).toHaveURL(new RegExp(`/finance/bills/${draft.id}`))
  await expect(page.getByText(/Waiting for approval by/)).toBeVisible()
  await expect(page.getByText('BUA-invoice.pdf')).toBeVisible()
})
