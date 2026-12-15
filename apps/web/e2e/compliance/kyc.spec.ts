import { BUYERS, expect, ID_PHOTO, openBuyer, sheetOf, test, toastOf } from '../support/buyers'

// J-CMP-01 Verify a buyer's KYC (Sales slice 2, manual path): Grace records a buyer's KYC at the
// site office, the ID number's rules and its mask; she can't verify what she entered; Ngozi opens
// the scan and verifies, flags another, and clears a flag with a note. Desktop and phone.

test.setTimeout(150_000)

// Fictional (NINs starting 000 are never issued).
const NIN = '00012345678'

test('Grace records KYC; the number is checked, then only ever shown masked', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  await openBuyer(grace, BUYERS.bola)
  await expect(
    grace.getByText('No KYC details yet. Add them before the buyer signs.'),
  ).toBeVisible()

  // Add KYC (1).
  await grace.getByRole('button', { name: 'Add KYC' }).click()
  const sheet = sheetOf(grace, 'Add KYC')
  await expect(
    sheet.getByText(
      'The law asks us to keep these details. Only people who handle KYC can see them.',
    ),
  ).toBeVisible()
  await sheet.getByRole('group', { name: 'ID type' }).getByText('NIN', { exact: true }).click()
  const idNumber = sheet.getByLabel('ID number')
  await idNumber.fill('000123456')
  await idNumber.blur()
  await expect(sheet.getByText('NIN has 11 digits. This one has 9.')).toBeVisible()
  await idNumber.fill(NIN)
  await idNumber.blur()
  await expect(sheet.getByText('NIN has 11 digits. This one has 9.')).toBeHidden()

  await sheet.getByLabel('Choose file').setInputFiles(ID_PHOTO)
  await expect(sheet.getByText('site-gps.jpg', { exact: true })).toBeVisible()
  await sheet.getByLabel('Residential address').fill('14 Adeola Odeku Street, Victoria Island')
  await sheet.getByLabel('Occupation').fill('Pharmacist')
  await sheet.getByLabel(/^Source of funds/).selectOption('business')
  await sheet
    .getByRole('group', { name: /in public office/ })
    .getByText('No', { exact: true })
    .click()

  // Save KYC (2): complete, so it waits for someone else.
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(toastOf(grace, 'KYC saved · ready to verify')).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(grace.getByText('Pending verification').first()).toBeVisible()
  await expect(grace.getByText('NIN •••••5678')).toBeVisible()

  // The maker can't be the checker.
  await expect(grace.getByRole('button', { name: 'Verify KYC' })).toHaveCount(0)
  await expect(
    grace.getByText('You entered these details, so someone else verifies them.'),
  ).toBeVisible()

  // Nowhere on the page, in any form, is more than the last four.
  expect(await grace.content()).not.toContain(NIN)
  await grace.getByRole('button', { name: 'Edit KYC' }).click()
  await expect(sheetOf(grace, 'Edit KYC').getByText('•••••5678')).toBeVisible()
  expect(await grace.content()).not.toContain('0001234')
})

test('Ngozi opens the scan and verifies; she flags another and clears a flag with a note', async ({
  signIn,
}) => {
  const ngozi = await signIn('landLegal')
  await ngozi.goto('/sales/buyers?kyc=pending')
  await ngozi
    .getByRole('link', { name: new RegExp(`^${BUYERS.ifeoma}`) })
    .first()
    .click()
  await expect(ngozi.getByRole('heading', { name: BUYERS.ifeoma, level: 1 })).toBeVisible()

  // The scan downloads through a fresh 5-minute link (attachment only, never inline: files from
  // outside are not yet malware-scanned), named without the buyer's name.
  const [scan] = await Promise.all([
    ngozi.waitForEvent('download'),
    ngozi.getByRole('button', { name: 'Download id scan' }).click(),
  ])
  expect(scan.suggestedFilename()).not.toContain(BUYERS.ifeoma)

  await ngozi.getByRole('button', { name: 'Verify KYC' }).click()
  const verify = ngozi.getByRole('alertdialog', { name: `Verify ${BUYERS.ifeoma}'s KYC?` })
  await expect(verify.getByText(/Passport •••••\w{4}/)).toBeVisible()
  await verify.getByRole('button', { name: 'Verify KYC' }).click()
  await expect(toastOf(ngozi, `${BUYERS.ifeoma}'s KYC is verified`)).toBeVisible()
  await expect(ngozi.getByText(/^Verified by Ngozi Adeyemi, /)).toBeVisible()

  // Flag a verified record: the note says what needs checking.
  await ngozi.getByRole('button', { name: 'Flag' }).click()
  const flag = ngozi.getByRole('alertdialog', { name: `Flag ${BUYERS.ifeoma}'s KYC?` })
  await flag.getByRole('button', { name: 'Flag KYC' }).click()
  await expect(flag.getByText('Say what needs checking')).toBeVisible()
  await flag
    .getByLabel('What needs checking?')
    .fill('Passport photo page is blurred. Asked for a new scan.')
  await flag.getByRole('button', { name: 'Flag KYC' }).click()
  await expect(toastOf(ngozi, `${BUYERS.ifeoma}'s KYC is flagged`)).toBeVisible()
  await expect(ngozi.getByText(/^Flagged by Ngozi Adeyemi, /)).toBeVisible()

  // Clearing a flag needs a note.
  await openBuyer(ngozi, BUYERS.ebube)
  await ngozi.getByRole('button', { name: 'Verify KYC' }).click()
  const clear = ngozi.getByRole('alertdialog', { name: `Verify ${BUYERS.ebube}'s KYC?` })
  await clear.getByRole('button', { name: 'Verify KYC' }).click()
  await expect(clear.getByText('Say what you checked to clear the flag')).toBeVisible()
  await clear.getByLabel('Note').fill('Certified CAC copy received and matches the RC search.')
  await clear.getByRole('button', { name: 'Verify KYC' }).click()
  await expect(toastOf(ngozi, `${BUYERS.ebube}'s KYC is verified`)).toBeVisible()
})
