import {
  attachInvoice,
  checked,
  confirmSend,
  dayText,
  expect,
  isPhone,
  line,
  monthOf,
  newBill,
  openBill,
  pickVendor,
  plusDays,
  saveDraft,
  sendButton,
  sendSheet,
  test,
  toastOf,
  typeInvoice,
} from '../support/bills'

// J-FIN-06 steps 1-2 (Finance slice 8 PR 3), clicked through on real data: New bill from PO-0008
// (2,000 bags delivered in two loads), its refusals in words, then Save draft, Send for approval
// and Aisha's approval from the inbox, ending on the approved bill with its journal entry.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const BUA = 'BUA Distributors Ltd'

test('Chidinma records BUA from the PO, sends it, and Aisha approves it into the books', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('officer')
  const vg = fixture.entities.victoria.id
  await newBill(page, vg)
  await checked(page)

  await pickVendor(page, BUA)
  await expect(page.getByText(/Company · TIN ••••\d{4} · VAT registered/)).toBeVisible()
  // PO-0006 is left with what the draft doesn't hold; PO-0007 is billed out, so it isn't offered.
  const po = fixture.billingPo.reference
  await expect(page.getByRole('button', { name: new RegExp(`From ${po}`) })).toContainText(
    '2,000 of 2,000 bags not billed',
  )
  await expect(
    page.getByRole('button', { name: new RegExp(`From ${fixture.pos.received?.reference}`) }),
  ).toHaveCount(0)
  await expect(
    page.getByRole('button', {
      name: new RegExp(`From ${fixture.pos.partlyReceived?.reference}`),
    }),
  ).toContainText('100 of 150 bags not billed')
  await checked(page)
  await page.getByRole('button', { name: new RegExp(`From ${po}`) }).click()

  const first = line(page, 1)
  await expect(first).toContainText('Received 2,000 · billed 0 · available 2,000')
  await expect(first.getByLabel(/^Quantity/)).toHaveValue('2000')
  await expect(first.getByLabel('Rate')).toHaveValue('9,800.00')
  await expect(first.getByRole('status').or(first.locator('output'))).toContainText(
    '₦19,600,000.00',
  )
  await expect(first.getByLabel('WHT category')).toHaveValue('supply_goods')
  await expect(first).toContainText('Goods bought from a dealer')

  // Nothing typed: Send is off until the invoice is attached.
  await expect(sendButton(page)).toBeDisabled()
  await expect(page.getByText('Attach the invoice to send this bill')).toBeVisible()
  await expect(page.getByText(/Lines ₦21,070,000.00 · type the invoice total/)).toBeVisible()

  // Save draft with nothing typed: the fields say why and nothing is saved.
  await saveDraft(page).click()
  await expect(page.getByText("Enter the vendor's invoice number")).toBeVisible()
  await expect(page.getByLabel('Invoice number')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByLabel('Invoice number')).toBeFocused()
  await expect(page).toHaveURL(/\/finance\/bills\/new/)
  await checked(page)

  // Received-not-billed limit, in words.
  await first.getByLabel(/^Quantity/).fill('2001')
  await typeInvoice(page, { number: 'BUA-INV-55821', date: fixture.today, total: '21080535' })
  await saveDraft(page).click()
  await expect(
    page.getByText(`Only 2,000 bags are received and not billed on ${po}.`),
  ).toBeVisible()
  await expect(first.getByLabel(/^Quantity/)).toBeFocused()
  await first.getByLabel(/^Quantity/).fill('2000')

  // Invoice total: live, within ₦1.00.
  await typeInvoice(page, { total: '21070500' })
  await expect(page.getByText('Differs by ₦500.00')).toBeVisible()
  await typeInvoice(page, { total: '21070000.40' })
  await expect(page.getByText('Differs by ₦0.40 · posted as rounding')).toBeVisible()
  await typeInvoice(page, { total: '21070001' })
  await expect(page.getByText('Differs by ₦1.00', { exact: true })).toBeVisible()
  await saveDraft(page).click()
  await expect(
    page.getByText(
      'The lines come to ₦21,070,000.00 and the invoice says ₦21,070,001.00. Check the lines or the invoice total.',
    ),
  ).toBeVisible()
  await typeInvoice(page, { total: '21070000' })
  await expect(page.getByText('Matches', { exact: true })).toBeVisible()

  // A different price is amber, never hidden.
  await first.getByLabel('Rate').fill('9900')
  await expect(first).toContainText('₦9,900.00 a bag · PO says ₦9,800.00')
  await expect(page.getByText(/VAT on the PO was ₦1,470,000.00/)).toBeVisible()
  await first.getByLabel('Rate').fill('9800')
  await expect(first).not.toContainText('PO says')

  await attachInvoice(page)
  await expect(sendButton(page)).toBeEnabled()
  await checked(page)

  await sendButton(page).click()
  await expect(sendSheet(page)).toContainText('BUA Distributors Ltd')
  await sendSheet(page).getByRole('button', { name: 'Send for approval' }).click()
  await expect(sendSheet(page).getByText('Tell the approver why.')).toBeVisible()
  await confirmSend(page)
  await expect(toastOf(page, /approval/i).first()).toBeVisible()

  await expect(page).toHaveURL(/\/finance\/bills\/[0-9a-f-]{36}/)
  const id = page.url().match(/bills\/([0-9a-f-]{36})/)?.[1] ?? ''
  await expect(page.getByRole('heading', { level: 1 })).toContainText('BUA-INV-55821')
  await expect(page.getByText(/Waiting for approval by/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel request' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
  await checked(page)
  const number = (await page.getByRole('heading', { level: 1 }).textContent())?.match(
    /BILL-\d{4}/,
  )?.[0]

  const aisha = await signIn('finance')
  await aisha.goto('/approvals')
  await aisha.getByRole('link', { name: new RegExp(`Bill ${number} · ${BUA}`) }).click()
  await expect(aisha.getByText('added to the project', { exact: false }).first()).toBeVisible()
  await expect(aisha.getByText(/WHT about ₦392,000.00 · 2% supply of goods/).first()).toBeVisible()
  await expect(aisha.getByText(new RegExp(fixture.billingPo.grns.join(', '))).first()).toBeVisible()
  await checked(aisha)
  await aisha
    .getByRole('button', { name: /^Approve ₦21,070,000(\.00)? bill$/ })
    .first()
    .click()
  await expect(toastOf(aisha, new RegExp(`${number} approved · JE-\\d{4} posted`))).toBeVisible()

  await openBill(aisha, id, number ?? '')
  await expect(aisha.getByRole('heading', { level: 1 })).toContainText(number ?? '')
  await expect(aisha.getByText('Approved', { exact: true }).first()).toBeVisible()
  const entry = aisha.getByRole('link', { name: /^JE-\d{4} · / })
  await expect(entry).toBeVisible()
  await expect(aisha.getByText('added to the project', { exact: false })).toBeVisible()
  await expect(aisha.getByText('− ₦392,000.00')).toBeVisible()
  await expect(aisha.getByText('₦20,678,000.00')).toBeVisible()
  await expect(aisha.getByText("Rules aren't confirmed by an accountant yet.")).toBeVisible()
  for (const grn of fixture.billingPo.grns) {
    await expect(aisha.getByRole('list', { name: 'Deliveries' })).toContainText(grn)
  }
  await checked(aisha)
  await entry.click()
  await expect(aisha.getByRole('heading', { level: 1, name: /^JE-\d{4} · / })).toBeVisible()
  await expect(aisha.getByText(/2120/).first()).toBeVisible()
})

test('a repeated invoice number and closed bill dates are refused in words', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('officer')
  await newBill(page, fixture.entities.victoria.id, `&po=${fixture.billingPo.id}`)
  await expect(line(page, 1)).toContainText('available 2,000')

  // The same invoice as BILL-0001, written differently.
  await typeInvoice(page, { number: 'bua inv 50001', date: fixture.today, total: '21070000' })
  await saveDraft(page).click()
  await expect(
    page.getByText(
      `bua inv 50001 from ${BUA} is already recorded as ${fixture.bills.approved.number}.`,
    ),
  ).toBeVisible()
  await expect(page.getByLabel('Invoice number')).toHaveAttribute('aria-invalid', 'true')
  await typeInvoice(page, { number: 'BUA-INV-55830' })

  // An invoice dated in the locked month is booked on the first open day, and says why.
  await typeInvoice(page, { date: fixture.lockedThrough })
  await expect(page.getByLabel('Booked on')).toHaveValue(plusDays(fixture.lockedThrough, 1))
  const locked = monthOf(fixture.lockedThrough)
  await expect(page.getByText(`${locked} is locked, so this bill is booked on`)).toBeVisible()
  await page.getByLabel('Booked on').fill(fixture.lockedThrough)
  await saveDraft(page).click()
  await expect(
    page.getByText(`${locked} ${fixture.lockedThrough.slice(0, 4)} is locked`).first(),
  ).toBeVisible()
  await expect(page).toHaveURL(/\/finance\/bills\/new/)

  // Before the books start.
  await typeInvoice(page, { date: fixture.startOn })
  await page.getByLabel('Booked on').fill(fixture.startOn)
  await saveDraft(page).click()
  // A day before the books start says so, even with a later month locked (ledger `closedFor`).
  await expect(
    page.getByRole('alert').filter({
      hasText: `Books for ${fixture.entities.victoria.name} in Vento Real Estate start on ${dayText(plusDays(fixture.startOn, 1))}. Date it later, or ask your accountant to adjust the opening balances.`,
    }),
  ).toBeVisible()
  await expect(page).toHaveURL(/\/finance\/bills\/new/)
  await checked(page)

  // What was typed is still there, and the same form saves once the date is open.
  await expect(page.getByLabel('Invoice number')).toHaveValue('BUA-INV-55830')
  await typeInvoice(page, { date: fixture.today })
  await page.getByLabel('Booked on').fill(fixture.today)
  await saveDraft(page).click()
  await expect(toastOf(page, /saved as a draft/)).toBeVisible()
  await expect(page.getByText('Draft', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Attach the invoice to send this bill').first()).toBeVisible()
})

test('a company with no books gets the books words and no form', async ({ signIn, fixture }) => {
  const page = await signIn('officer')
  await newBill(page, fixture.entities.parkview.id)
  await expect(
    page.getByText(
      `Start ${fixture.entities.parkview.name}'s books first. Bills post to the ledger, so they wait for its opening balances.`,
    ),
  ).toBeVisible()
  await expect(page.getByLabel('Who sent the invoice?')).toHaveCount(0)
  await checked(page)
  await page.getByRole('link', { name: 'Open Books settings' }).click()
  await expect(page).toHaveURL(/\/finance\/accounting\/books/)
})

test('leaving a half-typed bill asks first, and Change goes back to the vendor step', async ({
  signIn,
  fixture,
}, info) => {
  const page = await signIn('officer')
  await newBill(page, fixture.entities.victoria.id)
  await pickVendor(page, BUA)
  await page.getByRole('button', { name: 'Change vendor' }).click()
  await expect(page.getByLabel('Who sent the invoice?')).toBeVisible()
  await pickVendor(page, BUA)
  await page.getByRole('button', { name: 'Add lines without a PO' }).click()
  await expect(page.getByText('Lines without a purchase order')).toBeVisible()
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await expect(page.getByLabel('Who sent the invoice?')).toBeVisible()
  await pickVendor(page, BUA)
  await page.getByRole('button', { name: 'Add lines without a PO' }).click()
  await typeInvoice(page, { number: 'BUA-1' })
  await page.getByRole('link', { name: 'Bills' }).first().click()
  const guard = page.getByRole('alertdialog', { name: 'Leave this bill?' })
  await expect(guard).toBeVisible()
  await guard.getByRole('button', { name: /Keep|Stay|Cancel/ }).click()
  await expect(page.getByLabel('Invoice number')).toHaveValue('BUA-1')
  await page.getByRole('link', { name: 'Bills' }).first().click()
  await guard.getByRole('button', { name: /Discard|Leave/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Bills' })).toBeVisible()
  if (isPhone(info)) await expect(page.getByRole('list', { name: 'Bills' })).toBeVisible()
})
