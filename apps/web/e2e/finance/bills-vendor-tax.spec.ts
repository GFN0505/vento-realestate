import { checked, expect, isPhone, openBill, test, toastOf } from '../support/bills'

// Vendor tax details (Finance slice 8 PR 3, decision 0081): a company's TIN is read from its
// contact; a person's NIN or Tax ID is typed, sealed and shown as its last 4 only, and the number
// never reaches the address, the page or another request.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const NIN = '12345673921'
const TAX_ID = '9876543210417'

test('a person’s NIN is sealed: added, replaced, removed, never shown or put in the address', async ({
  signIn,
  fixture,
}, info) => {
  const page = await signIn('officer')
  const seen: { url: string; body: string }[] = []
  page.on('request', (r) => seen.push({ url: r.url(), body: r.postData() ?? '' }))
  await page.goto(`/vendors/${fixture.vendors.ade}`)
  const card = page.getByRole('region', { name: 'Tax details' })
  await expect(card).toContainText('No tax ID')
  await checked(page)

  const edit = card.getByRole('button', { name: 'Edit tax details' })
  await edit.click()
  const sheet = page.getByRole('dialog', { name: 'Tax details' })
  await expect(sheet).toContainText('Ade Okafor')
  await expect(page).toHaveURL(/sheet=tax/)
  if (!isPhone(info))
    await expect(sheet.getByRole('switch', { name: /Resident in Nigeria/ })).toBeFocused()
  await checked(page)

  // A resident person needs a state; the number needs its digits.
  await sheet.getByRole('button', { name: 'Add', exact: true }).click()
  await sheet.getByRole('textbox', { name: 'NIN' }).fill('12345')
  await sheet.getByRole('button', { name: 'Save tax details' }).click()
  await expect(sheet.getByText('Pick the state this person lives in.')).toBeVisible()
  await expect(sheet.getByText('A NIN has 11 digits. This one has 5.')).toBeVisible()
  await expect(sheet.getByLabel('State')).toBeFocused()
  await sheet.getByLabel('State').selectOption({ label: 'Lagos' })
  await sheet.getByRole('textbox', { name: 'NIN' }).fill('1234567890A')
  await sheet.getByRole('button', { name: 'Save tax details' }).click()
  await expect(sheet.getByText('A NIN has digits only.')).toBeVisible()

  // Closing with changes asks first.
  await sheet.getByRole('button', { name: 'Cancel', exact: true }).last().click()
  const discard = page.getByRole('alertdialog')
  await expect(discard).toBeVisible()
  await discard.getByRole('button', { name: /Keep|Cancel/ }).click()
  await expect(sheet).toBeVisible()

  await sheet.getByRole('textbox', { name: 'NIN' }).fill(NIN)
  await sheet.getByRole('button', { name: 'Save tax details' }).click()
  await expect(toastOf(page, 'Tax details saved')).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(card).toContainText('NIN ••••3921')
  await expect(card).toContainText('Resident in Nigeria · Lagos')

  // Read back after a reload: still only the last 4, and the field starts empty.
  await page.reload()
  await expect(card).toContainText('NIN ••••3921')
  await edit.click()
  await expect(sheet.getByRole('textbox')).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Replace' }).click()
  await sheet.getByText('Tax ID', { exact: true }).last().click()
  await expect(sheet.getByRole('textbox', { name: 'Tax ID' })).toHaveValue('')
  await sheet.getByRole('textbox', { name: 'Tax ID' }).fill(TAX_ID)
  await sheet.getByRole('button', { name: 'Save tax details' }).click()
  await expect(card).toContainText('Tax ID ••••0417')

  await edit.click()
  await sheet.getByRole('button', { name: 'Remove' }).click()
  await expect(sheet).toContainText('Removed when you save.')
  await sheet.getByRole('button', { name: 'Keep it' }).click()
  await sheet.getByRole('button', { name: 'Remove' }).click()
  await sheet.getByRole('button', { name: 'Save tax details' }).click()
  await expect(card).toContainText('No tax ID')

  // The numbers travel only in the update's body.
  for (const number of [NIN, TAX_ID]) {
    expect(seen.filter((r) => r.url.includes(number))).toEqual([])
    expect(
      seen.filter((r) => r.body.includes(number) && !r.url.includes('/finance/vendorTax/update')),
    ).toEqual([])
    await expect(page.locator('body')).not.toContainText(number)
    expect(page.url()).not.toContain(number)
  }
  const stored = await page.evaluate(() =>
    JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state]),
  )
  expect(stored).not.toContain(NIN)
  expect(stored).not.toContain(TAX_ID)
})

test('a company’s TIN is read-only here, and a declared small company shows its rule', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('officer')
  // From the bill's vendor card.
  await openBill(page, fixture.bills.smallBusiness.id, fixture.bills.smallBusiness.number)
  await page.getByRole('link', { name: 'Edit tax details' }).click()
  const sheet = page.getByRole('dialog', { name: 'Tax details' })
  await expect(sheet).toBeVisible()
  await expect(sheet).toContainText("A company's TIN is on its contact details")
  await expect(sheet.getByRole('textbox', { name: 'NIN' })).toHaveCount(0)
  await expect(sheet).toContainText(
    'From 1 Jan 2027, no WHT on payments to them while they have a TIN.',
  )
  const small = sheet.getByRole('switch', { name: /Declared a small company/ })
  await expect(small).toBeChecked()
  await checked(page)
  await small.click()
  // Unticked, the day they declared goes with it.
  await expect(sheet.getByLabel('Declared on')).toHaveCount(0)
  await sheet.getByRole('switch', { name: /Based in Nigeria/ }).click()
  await expect(sheet.getByLabel(/^State/)).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Save tax details' }).click()
  await expect(toastOf(page, 'Tax details saved')).toBeVisible()
  const card = page.getByRole('region', { name: 'Tax details' })
  await expect(card).toContainText('Based outside Nigeria')
  await expect(card).toContainText('Declared a small companyNo')
})

test('two people editing: Check the latest keeps what was typed', async ({ signIn, fixture }) => {
  const first = await signIn('officer')
  await first.goto(`/vendors/${fixture.vendors.ade}?sheet=tax`)
  const second = await first.context().newPage()
  await second.goto(`/vendors/${fixture.vendors.ade}?sheet=tax`)
  const a = first.getByRole('dialog', { name: 'Tax details' })
  const b = second.getByRole('dialog', { name: 'Tax details' })
  await a.getByLabel('State').selectOption({ label: 'Lagos' })
  await b.getByLabel('State').selectOption({ label: 'Ogun' })
  await a.getByRole('button', { name: 'Save tax details' }).click()
  await expect(toastOf(first, 'Tax details saved')).toBeVisible()
  await b.getByRole('button', { name: 'Save tax details' }).click()
  await expect(b.getByRole('alert')).toContainText("Someone changed this vendor's details.")
  await expect(b.getByRole('button', { name: 'Save tax details' })).toBeDisabled()
  await b.getByRole('button', { name: 'Check the latest' }).click()
  await expect(b.getByText(/You both changed state/)).toBeVisible()
  await expect(b.getByLabel('State')).toHaveValue('Ogun')
  await b.getByRole('button', { name: 'Save tax details' }).click()
  await expect(b).toBeHidden()
  await expect(second.getByRole('region', { name: 'Tax details' })).toContainText(
    'Resident in Nigeria · Ogun',
  )
})
