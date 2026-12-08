import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { BUYERS, ID_PHOTO, openBuyer, sheetOf, toastOf } from '../support/buyers'
import {
  addBuyer,
  expect,
  expectInsideScreen,
  expectNoInnerOverflow,
  expectTapTarget,
  expectTheme,
  isPhone,
  test,
} from '../support/buyers-click'

// Click-through: the KYC sheet (Sales slice 2 PR 2): each ID type, the masked number and Replace,
// the passport's issuing country, a JPEG scan, a PDF refused for an ID scan and allowed for the
// CAC certificate, PEP with its note, source of funds, a company with RC, CAC and a director, and
// the sheet with the keyboard only. 375 px on the mobile project, 1280 px on desktop.

test.setTimeout(240_000)
// A click that can't land (covered, off screen) fails in 20 seconds with its reason, not at the end.
test.use({ actionTimeout: 20_000 })

const PDF = join(import.meta.dirname, '..', 'fixtures', 'files', 'survey-plan.pdf')

const idType = (sheet: ReturnType<typeof sheetOf>, name: RegExp | string) =>
  sheet.getByRole('group', { name: 'ID type' }).getByText(name, { exact: typeof name === 'string' })

async function typeId(sheet: ReturnType<typeof sheetOf>, value: string) {
  const field = sheet.getByLabel('ID number')
  await field.fill(value)
  await field.blur()
}

async function fillAbout(sheet: ReturnType<typeof sheetOf>, pep: 'Yes' | 'No' = 'No') {
  await sheet.getByLabel('Residential address').fill('14 Adeola Odeku Street, Victoria Island')
  await sheet.getByLabel('Occupation').fill('Pharmacist')
  await sheet.getByLabel(/^Source of funds/).selectOption('business')
  await sheet
    .getByRole('group', { name: /in public office/ })
    .getByText(pep, { exact: true })
    .click()
}

test('KYC sheet: NIN, passport and driving licence each ask for the right number, country and expiry', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await openBuyer(grace, BUYERS.bola)
  await grace.getByRole('button', { name: 'Add KYC' }).click()
  const sheet = sheetOf(grace, 'Add KYC')
  await expect(sheet.getByText('Choose the ID type first')).toBeVisible()

  // NIN: eleven digits, no expiry, no country.
  await idType(sheet, 'NIN').click()
  await expect(sheet.getByText('11 digits')).toBeVisible()
  await expect(sheet.getByLabel('ID expires')).toHaveCount(0)
  await expect(sheet.getByLabel('Issuing country')).toHaveCount(0)
  await typeId(sheet, '12AB')
  await expect(sheet.getByLabel('ID number')).toHaveAttribute('aria-invalid', 'true')
  await typeId(sheet, '00012345678')
  await expect(sheet.getByLabel('ID number')).not.toHaveAttribute('aria-invalid', 'true')

  // Passport: letters and digits, the issuing country (Nigeria first), an expiry date.
  await idType(sheet, 'Passport').click()
  await expect(sheet.getByLabel('Issuing country')).toHaveValue('NG')
  await expect(sheet.getByLabel('ID expires')).toBeVisible()
  await expect(sheet.getByText('As printed: 6 to 12 letters and digits')).toBeVisible()
  await typeId(sheet, 'X1')
  await expect(sheet.getByLabel('ID number')).toHaveAttribute('aria-invalid', 'true')
  await typeId(sheet, 'X00998877')
  await sheet.getByLabel('Issuing country').selectOption('GB')
  await sheet.getByLabel('ID expires').fill('2032-05-01')

  // Driving licence: its own hint and an expiry, no issuing country.
  await idType(sheet, /Driver/).click()
  await expect(sheet.getByText('As printed: 5 to 20 letters and digits')).toBeVisible()
  await expect(sheet.getByLabel('Issuing country')).toHaveCount(0)
  await expect(sheet.getByLabel('ID expires')).toBeVisible()

  // Back to passport and save, as a person abroad would.
  await idType(sheet, 'Passport').click()
  await typeId(sheet, 'X00998877')
  await sheet.getByLabel('Issuing country').selectOption('GB')
  await sheet.getByLabel('ID expires').fill('2032-05-01')
  await sheet.getByLabel('Choose file').setInputFiles(ID_PHOTO)
  await expect(sheet.getByText('site-gps.jpg', { exact: true })).toBeVisible()
  await fillAbout(sheet)
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(toastOf(grace, 'KYC saved · ready to verify')).toBeVisible()
  await expect(grace.getByText('Passport •••••8877 · expires 1 May 2032')).toBeVisible()
  await expect(grace.getByText('United Kingdom')).toBeVisible()
  await expect(grace.getByText('X00998877')).toHaveCount(0)
})

test('KYC sheet: a saved number shows as •••••last four, Replace number types a new one, Keep returns, a new type asks again', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await openBuyer(grace, BUYERS.ifeoma)
  await grace.getByRole('button', { name: 'Edit KYC' }).click()
  const sheet = sheetOf(grace, 'Edit KYC')
  await expect(sheet.getByText('•••••7730')).toBeVisible()
  await expect(sheet.getByText('Only the last four are ever shown.')).toBeVisible()
  await expect(sheet.getByRole('textbox', { name: 'ID number' })).toHaveCount(0)
  await expect(sheet.getByText('X00007730')).toHaveCount(0)

  await sheet.getByRole('button', { name: 'Replace number' }).click()
  const input = sheet.getByLabel('ID number')
  await expect(input).toBeVisible()
  await expect(input).toHaveValue('')
  await expect(input).toHaveAttribute('autocomplete', 'off')
  await input.fill('X0000ABCD')
  await sheet.getByRole('button', { name: 'Keep •••••7730' }).click()
  await expect(sheet.getByText('•••••7730')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Replace number' })).toBeVisible()

  // A different type makes the saved number meaningless.
  await idType(sheet, 'NIN').click()
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(sheet.getByText('Type the ID number again for the new ID')).toBeVisible()
  await expect(sheet.getByLabel('ID number')).toBeFocused()
  await typeId(sheet, '00098765432')
  await expect(sheet.getByText(/Add a photo of the new ID too/)).toBeVisible()
})

test('KYC sheet: a PDF is refused for the ID scan, a JPEG goes through, and the replaced scan can be viewed', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await openBuyer(grace, BUYERS.bola)
  await grace.getByRole('button', { name: 'Add KYC' }).click()
  const sheet = sheetOf(grace, 'Add KYC')
  await idType(sheet, 'NIN').click()
  await typeId(sheet, '00055566677')
  await sheet.getByLabel('Choose file').setInputFiles(PDF)
  await expect(sheet.getByText('survey-plan.pdf', { exact: true })).toBeVisible()
  await fillAbout(sheet)
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(sheet.getByText(/Add a photo of the ID \(JPG\)/)).toBeVisible()
  await expect(sheet).toBeVisible()
  await expect(sheet.getByLabel('Residential address')).toHaveValue(/Adeola Odeku/)

  // Remove the PDF, add the photo, save.
  await sheet
    .getByRole('button', { name: /Remove|Cancel upload|Delete/i })
    .first()
    .click()
  await sheet.getByLabel('Choose file').setInputFiles(ID_PHOTO)
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(toastOf(grace, 'KYC saved · ready to verify')).toBeVisible()
  await expect(grace.getByRole('button', { name: 'View id scan' })).toBeVisible()
  await grace.getByRole('button', { name: 'Edit KYC' }).click()
  const edit = sheetOf(grace, 'Edit KYC')
  await expect(edit.getByRole('button', { name: 'Replace', exact: true })).toBeVisible()
  await expect(edit.getByRole('button', { name: 'View id scan' })).toBeVisible()
})

test('KYC sheet: Yes to public office needs the role and checks; Other source of funds needs a few words', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await openBuyer(grace, BUYERS.bola)
  await grace.getByRole('button', { name: 'Add KYC' }).click()
  const sheet = sheetOf(grace, 'Add KYC')
  await expect(
    sheet.getByText('Asked for every buyer until the threshold is confirmed.'),
  ).toBeVisible()
  await expect(sheet.getByLabel('Source of funds', { exact: true })).toBeVisible()
  await expect(
    sheet.getByText('Is the buyer, or a close relative or associate, in public office?'),
  ).toBeVisible()

  await sheet
    .getByRole('group', { name: /in public office/ })
    .getByText('Yes', { exact: true })
    .click()
  await expect(sheet.getByLabel('Which public role, and what checks did you do?')).toBeVisible()
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(sheet.getByLabel('Which public role, and what checks did you do?')).toHaveAttribute(
    'aria-invalid',
    'true',
  )
  await sheet
    .getByRole('group', { name: /in public office/ })
    .getByText('No', { exact: true })
    .click()
  await expect(sheet.getByLabel('Which public role, and what checks did you do?')).toHaveCount(0)
  await sheet
    .getByRole('group', { name: /in public office/ })
    .getByText('Yes', { exact: true })
    .click()
  await sheet
    .getByLabel('Which public role, and what checks did you do?')
    .fill('Commissioner for Works, Lagos State. Checked the asset declaration.')

  await sheet.getByLabel(/^Source of funds/).selectOption('other')
  await expect(sheet.getByLabel('Tell us more')).toBeVisible()
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(sheet.getByLabel('Tell us more')).toHaveAttribute('aria-invalid', 'true')
  await sheet.getByLabel('Tell us more').fill('Sale of family land in Epe')
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(toastOf(grace, /KYC saved/)).toBeVisible()
  await expect(grace.getByText('Other: Sale of family land in Epe')).toBeVisible()
  await expect(grace.getByText(/Commissioner for Works/)).toBeVisible()
})

test('KYC sheet: a politically exposed buyer needs a note to verify, written by someone else', async ({
  fixture,
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await openBuyer(grace, BUYERS.bola)
  await grace.getByRole('button', { name: 'Add KYC' }).click()
  const sheet = sheetOf(grace, 'Add KYC')
  await idType(sheet, 'NIN').click()
  await typeId(sheet, '00044433322')
  await sheet.getByLabel('Choose file').setInputFiles(ID_PHOTO)
  await fillAbout(sheet, 'Yes')
  await sheet
    .getByLabel('Which public role, and what checks did you do?')
    .fill('Local government councillor')
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(toastOf(grace, 'KYC saved · ready to verify')).toBeVisible()
  expect(fixture.members.landLegal.email).toBeTruthy()

  const ngozi = await signInAt('landLegal')
  await openBuyer(ngozi, BUYERS.bola)
  await ngozi.getByRole('button', { name: 'Verify KYC' }).click()
  const verify = ngozi.getByRole('alertdialog', { name: `Verify ${BUYERS.bola}'s KYC?` })
  await verify.getByRole('button', { name: 'Verify KYC' }).click()
  await expect(verify.getByText('Say which public role, and the checks you did')).toBeVisible()
  await verify.getByLabel('Note').fill('Checked the register of interests and the councillor roll.')
  await verify.getByRole('button', { name: 'Verify KYC' }).click()
  await expect(toastOf(ngozi, `${BUYERS.bola}'s KYC is verified`)).toBeVisible()
})

test('KYC sheet: a company has a director, an RC number noted from Edit buyer, a JPEG for the ID and a PDF for the CAC certificate', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await grace.goto('/sales/buyers')
  await addBuyer(grace, {
    name: 'Ceda Properties Ltd',
    phone: '+2348120003333',
    kind: 'company',
    rcNumber: 'RC 2000111',
  })
  await grace.goto('/contacts')
  await grace
    .getByRole('link', { name: /^Ceda Properties Ltd/ })
    .first()
    .click()
  await grace.getByRole('button', { name: 'Add KYC' }).click()
  const sheet = sheetOf(grace, 'Add KYC')
  await expect(sheet.getByLabel("Director's full name")).toBeVisible()
  await expect(sheet.getByText('RC number 2000111. Change it in Edit buyer.')).toBeVisible()
  await expect(sheet.getByLabel('Registered address')).toBeVisible()
  await expect(sheet.getByLabel('Occupation')).toHaveCount(0)
  await expect(
    sheet.getByText('Is the director, or a close relative or associate, in public office?'),
  ).toBeVisible()
  await expect(sheet.getByText("Photo or scan of the director's ID")).toBeVisible()
  await expect(sheet.getByText('CAC certificate', { exact: true })).toBeVisible()

  await sheet.getByLabel("Director's full name").fill('Chinedu Okoro')
  await idType(sheet, 'NIN').click()
  await typeId(sheet, '00077788899')
  await sheet.getByLabel('Choose file').nth(0).setInputFiles(ID_PHOTO)
  await sheet.getByLabel('Choose file').nth(1).setInputFiles(PDF)
  await expect(sheet.getByText('survey-plan.pdf', { exact: true })).toBeVisible()
  await sheet.getByLabel('Registered address').fill('3 Marina, Lagos Island')
  await sheet.getByLabel(/^Source of funds/).selectOption('business')
  await sheet
    .getByRole('group', { name: /in public office/ })
    .getByText('No', { exact: true })
    .click()
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(toastOf(grace, 'KYC saved · ready to verify')).toBeVisible()
  await expect(grace.getByText('Chinedu Okoro')).toBeVisible()
  await expect(grace.getByText('CAC certificate', { exact: true })).toBeVisible()
  await expect(grace.getByText(/PDF · /)).toBeVisible()
  await expect(grace.getByText('Director', { exact: true })).toBeVisible()
})

test('KYC sheet: an ID date in the past warns, saves, and the card says Expired ID', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await openBuyer(grace, BUYERS.ifeoma)
  await grace.getByRole('button', { name: 'Edit KYC' }).click()
  const sheet = sheetOf(grace, 'Edit KYC')
  await sheet.getByLabel('ID expires').fill('2024-01-31')
  await expect(
    sheet.getByText(
      /This ID has expired\. You can save it, but it can't be verified until the buyer gives a new one\./,
    ),
  ).toBeVisible()
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(toastOf(grace, /KYC saved/)).toBeVisible()
  await expect(grace.getByText('Expired ID')).toBeVisible()
})

test('KYC sheet: with the keyboard only, open, choose the ID type, type, stay inside, discard and save a partial', async ({
  signInAt,
}, testInfo) => {
  const grace = await signInAt('sales')
  await openBuyer(grace, BUYERS.bola)
  const add = grace.getByRole('button', { name: 'Add KYC' })
  await add.focus()
  await grace.keyboard.press('Enter')
  const sheet = sheetOf(grace, 'Add KYC')
  await expect(sheet).toBeVisible()
  // Focus starts in the sheet, on the ID type (phones leave it, so the keyboard stays down).
  if (!isPhone(testInfo)) await expect(sheet.getByRole('radio').first()).toBeFocused()
  await sheet.getByRole('radio').first().focus()
  await grace.keyboard.press('ArrowRight')
  await grace.keyboard.press('Space')
  await expect(sheet.getByRole('radio', { name: 'Passport' })).toBeChecked()
  await grace.keyboard.press('Tab')
  await grace.keyboard.type('X00112233')
  await grace.keyboard.press('Tab')
  await expect(sheet.getByLabel('Issuing country')).toBeFocused()
  await sheet.getByLabel('Occupation').focus()
  await grace.keyboard.type('Surveyor')

  // Tab never leaves the sheet.
  for (let i = 0; i < 40; i++) {
    await grace.keyboard.press('Tab')
    const inside = await grace.evaluate(
      () =>
        !!document.activeElement?.closest('[role="dialog"]') ||
        document.activeElement === document.body,
    )
    expect(inside, 'focus left the sheet').toBe(true)
  }
  // Escape on something typed asks first; Keep editing returns, Discard closes and returns focus.
  await grace.keyboard.press('Escape')
  const prompt = grace.getByRole('alertdialog')
  await expect(prompt).toBeVisible()
  await grace.keyboard.press('Escape')
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await grace
    .getByRole('alertdialog')
    .getByRole('button', { name: /Discard/i })
    .click()
  await expect(sheet).toBeHidden()

  // Enter in a text field saves what is there: a partial save is allowed.
  await add.focus()
  await grace.keyboard.press('Enter')
  const again = sheetOf(grace, 'Add KYC')
  await again.getByLabel('Occupation').fill('Surveyor')
  await again.getByLabel('Occupation').press('Enter')
  await expect(toastOf(grace, /KYC saved · \d details? to add/)).toBeVisible()
  await expect(grace.getByText('Still needed:')).toBeVisible()
})

test('KYC sheet: closing it with Cancel puts focus back on the button that opened it', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await openBuyer(grace, BUYERS.bola)
  const add = grace.getByRole('button', { name: 'Add KYC' })
  await add.focus()
  await grace.keyboard.press('Enter')
  const sheet = sheetOf(grace, 'Add KYC')
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  await expect(add).toBeFocused()
})

for (const theme of ['light', 'dark'] as const) {
  test(`KYC sheet and its dialogs fit, and every control is tappable (${theme})`, async ({
    signInAt,
  }, testInfo) => {
    const ngozi = await signInAt('landLegal', theme)
    await openBuyer(ngozi, BUYERS.ifeoma)
    await expectTheme(ngozi, theme)
    await ngozi.getByRole('button', { name: 'Edit KYC' }).click()
    const sheet = sheetOf(ngozi, 'Edit KYC')
    await expect(sheet).toBeVisible()
    await expectSheetFits(ngozi, sheet, isPhone(testInfo))
    await expectNoInnerOverflow(sheet)
    if (isPhone(testInfo)) {
      for (const name of ['Save KYC', 'Cancel', 'Replace number'])
        await expectTapTarget(sheet.getByRole('button', { name }))
      await expectTapTarget(sheet.getByLabel('Occupation'))
      await expectTapTarget(sheet.getByLabel(/^Source of funds/))
    }
    await sheet.getByRole('button', { name: 'Cancel' }).click()
    await expect(sheet).toBeHidden()
    await ngozi.getByRole('button', { name: 'Verify KYC' }).click()
    const dialog = ngozi.getByRole('alertdialog')
    await expect(dialog).toBeVisible()
    await expectInsideScreen(ngozi, dialog)
    if (isPhone(testInfo)) await expectTapTarget(dialog.getByRole('button', { name: 'Verify KYC' }))
  })
}

async function expectSheetFits(page: Page, sheet: ReturnType<typeof sheetOf>, phone: boolean) {
  await expectInsideScreen(page, sheet)
  if (phone) expect((await sheet.boundingBox())?.width).toBeGreaterThanOrEqual(374)
}
