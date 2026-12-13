import { expect, openUnitSheet, test, toastOf } from '../support/subscriptions'

// J-SAL-03 (docs/journeys/04-sales.md): Grace holds a unit for a buyer from the unit sheet, extends
// the hold once with a reason, releases it and takes the release back. A hold someone else made
// is released only by a person who approves sales; a viewer only reads it.

test('Grace reserves A-15 for Tunde, extends the hold once, releases it and undoes that', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const sheet = await openUnitSheet(
    grace,
    fixture.projects['Victoria Gardens Phase 2'] ?? '',
    'A-15',
  )

  await sheet.getByRole('button', { name: 'Reserve', exact: true }).click()
  const form = sheet.getByRole('form', { name: 'Reserve A-15' })
  // Nothing picked yet: the field says so, nothing is sent.
  await form.getByRole('button', { name: /^Reserve for \d+ hours$/ }).click()
  await expect(form.getByText('Choose the buyer, or add them')).toBeVisible()
  await form.getByRole('searchbox', { name: 'Buyer' }).fill('Tunde')
  await form.getByRole('button', { name: /^Tunde Bakare/ }).click()
  await expect(form.getByText(/^Held until /)).toBeVisible()
  await form.getByRole('button', { name: /^Reserve for \d+ hours$/ }).click()
  await expect(toastOf(grace, 'A-15 reserved for Tunde Bakare')).toBeVisible()
  await expect(
    sheet.getByRole('heading', { name: /^Reserved for Tunde Bakare · ends in/ }),
  ).toBeVisible()

  // Extend once, with a reason.
  await sheet.getByRole('button', { name: 'Extend hold' }).click()
  await sheet.getByRole('button', { name: /^Extend by \d+ hours$/ }).click()
  await expect(sheet.getByText('Say why, in a few words')).toBeVisible()
  await sheet.getByRole('textbox', { name: 'Why extend it?' }).fill('Transfer clears Monday')
  await sheet.getByRole('button', { name: /^Extend by \d+ hours$/ }).click()
  await expect(toastOf(grace, 'Hold on A-15 extended')).toBeVisible()
  await expect(sheet.getByText(/· extended by Grace Umeh/)).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Extend hold' })).toHaveCount(0)

  // Release, then Undo puts the same hold back.
  await sheet.getByRole('button', { name: 'Release', exact: true }).click()
  await expect(toastOf(grace, 'A-15 released')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Reserve', exact: true })).toBeVisible()
  await grace
    .getByRole('region', { name: /^Notifications/ })
    .getByRole('listitem')
    .filter({ hasText: 'A-15 released' })
    .getByRole('button', { name: 'Undo' })
    .click()
  await expect(toastOf(grace, 'A-15 is reserved for Tunde Bakare again')).toBeVisible()
  await expect(sheet.getByRole('heading', { name: /^Reserved for Tunde Bakare/ })).toBeVisible()
})

test('Grace reserves for a new buyer added on the spot', async ({ fixture, signIn }) => {
  const grace = await signIn('sales')
  const sheet = await openUnitSheet(
    grace,
    fixture.projects['Victoria Gardens Phase 2'] ?? '',
    'A-16',
  )
  await sheet.getByRole('button', { name: 'Reserve', exact: true }).click()
  const form = sheet.getByRole('form', { name: 'Reserve A-16' })
  await form.getByRole('button', { name: 'New buyer' }).click()
  await form.getByRole('button', { name: /^Reserve for/ }).click()
  await expect(form.getByRole('textbox', { name: 'Full name' })).toHaveAttribute(
    'aria-invalid',
    'true',
  )
  await form.getByRole('textbox', { name: 'Full name' }).fill('Emeka Obi')
  const digits = String(Date.now()).slice(-7)
  await form.getByRole('textbox', { name: 'Phone (WhatsApp)' }).fill(`803${digits}`)
  // A +234 number: the country is Nigeria already.
  await expect(form.getByRole('combobox', { name: 'Country of residence' })).toHaveValue('NG')
  await form.getByRole('button', { name: /^Reserve for/ }).click()
  await expect(toastOf(grace, 'A-16 reserved for Emeka Obi')).toBeVisible()
})

test("Ifeoma's hold on C-05: the owner may release it, the auditor only reads it", async ({
  fixture,
  signIn,
}) => {
  const lekki = fixture.projects['Lekki Pearl'] ?? ''
  const auditor = await signIn('auditor')
  const seen = await openUnitSheet(auditor, lekki, 'C-05')
  await expect(
    seen.getByRole('heading', { name: /^Reserved for Ifeoma Nnaji · ends in/ }),
  ).toBeVisible()
  await expect(seen.getByRole('button', { name: 'Release', exact: true })).toHaveCount(0)
  await expect(seen.getByRole('button', { name: 'Start subscription' })).toHaveCount(0)
  // Whose hold it is, and what to do about it.
  await expect(seen.getByText(/^Held by Grace Umeh\. Ask them to release it/)).toBeVisible()

  const owner = await signIn('owner')
  const sheet = await openUnitSheet(owner, lekki, 'C-05')
  await expect(sheet.getByText(/· by Grace Umeh/)).toBeVisible()
  await sheet.getByRole('button', { name: 'Release', exact: true }).click()
  await expect(toastOf(owner, 'C-05 released')).toBeVisible()
})

test('A unit on offer shows its subscription', async ({ fixture, signIn }) => {
  const grace = await signIn('sales')
  const sheet = await openUnitSheet(
    grace,
    fixture.projects['Victoria Gardens Phase 2'] ?? '',
    'A-14',
  )
  await expect(sheet.getByText(/^On offer to Adaeze Okonkwo ·/)).toBeVisible()
  await sheet.getByRole('link', { name: /^SUB-/ }).click()
  await expect(grace.getByRole('heading', { level: 1, name: /^SUB-/ })).toBeVisible()
})
