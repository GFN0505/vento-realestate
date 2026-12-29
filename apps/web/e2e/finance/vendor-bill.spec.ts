import {
  attachInvoice,
  checked,
  confirmSend,
  expect,
  line,
  openBill,
  pickVendor,
  plusDays,
  sendButton,
  test,
  toastOf,
  typeInvoice,
} from '../support/bills'

// J-FIN-06 steps 1–2, as the journey reads (docs/journeys/05-finance.md), on desktop and at
// 375 px: Finance → Bills → New bill → BUA Distributors Ltd → From the PO, the lines filled with
// what's received and not billed, the invoice typed, Send for approval; the maker can't approve,
// and Aisha approves from the Approvals inbox into the books. Payment, WHT remittance and credit
// notes (steps 3–4) come with slices 9–10. The clicks off the journey are in bills-*.spec.ts.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const BUA = 'BUA Distributors Ltd'

test('J-FIN-06: a bill from the PO is sent, refused to its maker, and approved by Aisha', async ({
  signIn,
  fixture,
}) => {
  const vg = fixture.entities.victoria
  const po = fixture.billingPo.reference

  // Step 1. Finance → Bills → New bill (1).
  const grace = await signIn('officer')
  await grace.goto(`/finance?entity=${vg.id}`)
  await grace.getByRole('link', { name: 'Bills', exact: true }).first().click()
  await expect(grace.getByRole('heading', { level: 1, name: 'Bills' })).toBeVisible()
  await grace.getByRole('link', { name: 'New bill' }).first().click()
  await expect(grace.getByRole('heading', { level: 1, name: 'New bill' })).toBeVisible()
  await expect(grace).toHaveURL(new RegExp(`entity=${vg.id}`))

  // The vendor, then From the PO (2): what's received and not billed, at the PO rate.
  await pickVendor(grace, BUA)
  await grace.getByRole('button', { name: new RegExp(`From ${po}`) }).click()
  const first = line(grace, 1)
  await expect(first).toContainText('Received 2,000 · billed 0 · available 2,000')
  await expect(first.getByLabel(/^Quantity/)).toHaveValue('2000')
  await expect(first.getByLabel('Rate')).toHaveValue('9,800.00')
  await expect(first.locator('output')).toContainText('₦19,600,000.00')
  await expect(first).toContainText('₦1,470,000.00')
  // The WHT category comes from the vendor: a dealer supplies goods.
  await expect(first.getByLabel('WHT category')).toHaveValue('supply_goods')

  // The invoice: number, date, the bill date following it, due in 30 days.
  await typeInvoice(grace, { number: 'BUA-INV-55821', date: fixture.today, total: '21070000' })
  await expect(grace.getByLabel('Booked on')).toHaveValue(fixture.today)
  await expect(grace.getByLabel('Due date')).toHaveValue(plusDays(fixture.today, 30))
  await expect(grace.getByText('Matches', { exact: true })).toBeVisible()
  await attachInvoice(grace)
  await checked(grace)

  // Send for approval (3).
  await sendButton(grace).click()
  await confirmSend(grace)
  await expect(toastOf(grace, /approval/i).first()).toBeVisible()
  await expect(grace).toHaveURL(/\/finance\/bills\/[0-9a-f-]{36}/)
  const id = grace.url().match(/bills\/([0-9a-f-]{36})/)?.[1] ?? ''
  const heading = grace.getByRole('heading', { level: 1 })
  await expect(heading).toContainText('BUA-INV-55821')
  const number = (await heading.textContent())?.match(/BILL-\d{4}/)?.[0] ?? ''
  expect(number).not.toBe('')
  await expect(grace.getByText(/Waiting for approval by/)).toBeVisible()

  // Step 2. The maker can't approve: her request says so, with no Approve.
  await grace.getByRole('link', { name: 'See the request' }).click()
  await expect(grace.getByText('This is your own request.')).toBeVisible()
  await expect(grace.getByRole('button', { name: /^Approve / })).toHaveCount(0)
  await checked(grace)

  // Aisha approves from the Approvals inbox: the deliveries and the WHT preview are on it.
  const aisha = await signIn('finance')
  await aisha.goto('/approvals')
  await aisha.getByRole('link', { name: new RegExp(`Bill ${number} · ${BUA}`) }).click()
  await expect(aisha.getByText(/WHT about ₦392,000.00 · 2% supply of goods/).first()).toBeVisible()
  await expect(aisha.getByText(new RegExp(fixture.billingPo.grns.join(', '))).first()).toBeVisible()
  await checked(aisha)
  await aisha
    .getByRole('button', { name: /^Approve ₦21,070,000(\.00)? bill$/ })
    .first()
    .click()
  await expect(toastOf(aisha, new RegExp(`${number} approved · JE-\\d{4} posted`))).toBeVisible()

  // The bill is approved with its entry; the entry opens the bill again.
  await openBill(aisha, id, number)
  await expect(aisha.getByText('Approved', { exact: true }).first()).toBeVisible()
  await aisha.getByRole('link', { name: /^JE-\d{4} · / }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: /^JE-\d{4} · / })).toBeVisible()
  await expect(aisha.getByText(/2120/).first()).toBeVisible()
  await aisha.getByRole('link', { name: 'Open bill' }).first().click()
  await expect(aisha.getByRole('heading', { level: 1, name: new RegExp(number) })).toBeVisible()
  await checked(aisha)
})

test('J-FIN-06 from a received PO: ⋯ Record bill opens New bill with its lines', async ({
  signIn,
  fixture,
}) => {
  const grace = await signIn('officer')
  await grace.goto(`/purchase-orders/${fixture.billingPo.id}`)
  await expect(
    grace.getByRole('heading', { level: 1, name: new RegExp(fixture.billingPo.reference) }),
  ).toBeVisible()
  await grace.getByRole('button', { name: 'More actions' }).click()
  await grace.getByRole('menuitem', { name: 'Record bill' }).click()
  await expect(grace.getByRole('heading', { level: 1, name: 'New bill' })).toBeVisible()
  await expect(line(grace, 1)).toContainText('available 2,000')
  await expect(line(grace, 1).getByLabel('WHT category')).toHaveValue('supply_goods')
  await checked(grace)
})
