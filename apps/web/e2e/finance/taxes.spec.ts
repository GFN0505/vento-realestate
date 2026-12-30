import { paymentRows, payments } from '../support/bill-payments'
import { openBill } from '../support/bills'
import { newestEmail } from '../support/mailbox'
import {
  checked,
  dayText,
  dueIn,
  expect,
  exportSchedule,
  fromWema,
  isPhone,
  monthName,
  notes,
  nrs,
  ogun,
  openRemit,
  openTaxes,
  recordIn,
  remitSheet,
  remittances,
  test,
  toastOf,
} from '../support/taxes'

// J-FIN-06 step 4: remit the month's WHT, email the vendors their credit notes, give the
// accountant the schedule, and see it on the bill, the overview and Home.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

test('December’s WHT: remit to the NRS, email the credit notes, export the schedule', async ({
  signIn,
  fixture,
}, info) => {
  const { thisMonth, bills } = fixture.taxes
  const page = await signIn('finance')
  await page.goto('/finance')
  await page.getByRole('link', { name: 'Taxes', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Taxes' })).toBeVisible()
  await openTaxes(page, `?month=${thisMonth}`)

  await expect(nrs(page)).toContainText('₦892,000.00')
  await expect(nrs(page)).toContainText('2 payments · 2 vendors')
  await expect(nrs(page)).toContainText(`Due ${dayText(dueIn(thisMonth, 21))}`)
  await expect(ogun(page)).toContainText('₦40,000.00')
  await expect(ogun(page)).toContainText(dayText(dueIn(thisMonth, 30)))
  await expect(page.getByText('Due dates aren’t confirmed by an accountant yet.')).toBeVisible()
  await checked(page)

  const sheet = await openRemit(page, nrs(page))
  await expect(sheet).toContainText('₦892,000.00 from 2 payments to 2 vendors')
  await fromWema(page)
  await sheet.getByLabel('NRS receipt reference').fill('NRS-WHT-E2E-0048817')
  await expect(recordIn(page)).toHaveText('Record ₦892,000.00 remittance')
  await checked(page)
  await recordIn(page).click()
  await expect(
    toastOf(page, /WHT to the NRS recorded · ₦892,000\.00 · 2 credit notes ready/),
  ).toBeVisible()
  await expect(remitSheet(page)).toBeHidden()

  await expect(nrs(page)).toContainText(`Remitted ${dayText(fixture.today)}`)
  await expect(nrs(page).getByRole('button', { name: 'Record remittance' })).toHaveCount(0)
  const row = remittances(nrs(page))
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('ref NRS-WHT-E2E-0048817')
  await expect(row).toContainText('by Aisha Bello')
  await expect(row).toContainText('WHT-CN-0001 to WHT-CN-0002')

  await row.getByRole('button', { name: 'Email credit notes' }).click()
  await expect(toastOf(page, '2 credit notes emailed')).toBeVisible({ timeout: 30_000 })
  await expect(row).toContainText('All 2 emailed')
  const mail = await newestEmail(fixture.taxes.emails.bua, 'wht_credit_note')
  expect(mail.attachments?.map((a) => a.name)).toEqual([expect.stringMatching(/WHT-CN-000\d\.pdf/)])

  await row.getByRole('button', { name: 'Show credit notes' }).click()
  await expect(notes(nrs(page))).toHaveCount(2)
  const popup = page.waitForEvent('download')
  await notes(nrs(page)).first().getByRole('button', { name: 'Download WHT-CN-0001' }).click()
  expect((await popup).suggestedFilename()).toContain('WHT-CN-0001')

  const schedule = await exportSchedule(page, ogun(page))
  expect(schedule.name).toBe(`wht-schedule-ogun-${thisMonth}.csv`)
  expect(schedule.text).toContain('Ade Okafor')
  expect(schedule.text).toContain('••••4821')
  expect(schedule.text).not.toContain('7391-0026-04821')

  const paid = await exportSchedule(page, nrs(page))
  expect(paid.name).toBe(`wht-schedule-nrs-${thisMonth}.csv`)
  expect(paid.text).toContain('NRS-WHT-E2E-0048817')
  expect(paid.text).toContain('WHT-CN-0001')
  expect(paid.text).toContain('392000.00')

  // The entry opens: WHT payable per vendor against the bank.
  await row.getByRole('link', { name: /^JE-\d{4}/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: /^JE-\d{4}/ })).toBeVisible()
  await expect(page.locator('main')).toContainText('₦392,000.00')
  await expect(page.locator('main')).toContainText('₦500,000.00')
  await expect(page.locator('main')).toContainText('₦892,000.00')

  // The bill: steps 5 and 6 done; the payment can't be reversed, and says why.
  await openBill(page, bills.bua.id, bills.bua.number)
  await expect(page.getByRole('list', { name: 'Steps' })).toContainText('WHT remitted')
  await expect(page.getByRole('list', { name: 'Steps' })).toContainText(/WHT-CN-000\d/)
  await expect(payments(page)).toContainText(/Remitted .+ · WHT-CN-000\d/)
  const after = page.getByRole('region', { name: 'After payment' })
  await expect(after).toContainText(`Remitted ${dayText(fixture.today)} · ref NRS-WHT-E2E-0048817`)
  const billPdf = page.waitForEvent('download')
  await after.getByRole('button', { name: /^Download WHT-CN-/ }).click()
  expect((await billPdf).suggestedFilename()).toContain('WHT-CN-')
  await paymentRows(page)
    .getByRole('button', { name: /^More actions for the/ })
    .click()
  const reverse = page.getByRole('menuitem', { name: 'Reverse payment' })
  await expect(reverse).toHaveAttribute('aria-disabled', 'true')
  await expect(reverse).toHaveAccessibleDescription(
    /was remitted to the NRS .*NRS-WHT-E2E-0048817.*WHT-CN-000\d.*can’t be reversed/,
  )
  await reverse.click({ force: true })
  await expect(page.getByRole('dialog', { name: /^Reverse the/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  if (isPhone(info)) await checked(page)
})

test('what is due next: the overview tile and Finance Home open Taxes', async ({
  signIn,
  fixture,
}) => {
  const { lastMonth, thisMonth } = fixture.taxes
  const page = await signIn('finance')
  const due = dayText(dueIn(lastMonth, 21))
  const overdue = dueIn(lastMonth, 21) < fixture.today

  await page.goto('/finance')
  const tile = page.getByRole('group', { name: 'Taxes due next' })
  await expect(tile).toContainText(overdue ? `WHT to NRS overdue since ${due}` : `by ${due}`)
  await tile.getByRole('link', { name: 'Taxes due next' }).click()
  await expect(page).toHaveURL(new RegExp(`/finance/taxes\\?.*month=${lastMonth}`))
  await expect(page.getByRole('group', { name: 'Month', exact: true })).toContainText(
    monthName(lastMonth),
  )

  test.skip(!overdue && dueIn(lastMonth, 21) > fixture.today, 'Home lists it from 7 days before')
  await page.goto('/')
  const home = page.getByRole('main')
  await expect(home).toContainText(/Remit .+ WHT · ₦\d[\d,]*\.00 to the NRS/)
  await home
    .getByRole('link', { name: /Record remittance/ })
    .first()
    .click()
  await expect(remitSheet(page)).toContainText(monthName(lastMonth))
  await expect(page).not.toHaveURL(new RegExp(`month=${thisMonth}`))
  await fromWema(page)
  await remitSheet(page).getByLabel('NRS receipt reference').fill('NRS-HOME-1')
  await recordIn(page).click()
  await expect(remitSheet(page)).toBeHidden()
  await page.goto('/')
  await expect(page.getByRole('main')).not.toContainText(/Remit .+ WHT ·/)
})
