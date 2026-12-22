import { solidPng } from '../support/png'
import { expect, test } from '../support/sales'

// J-ONB-14 (Sales slice 3): the owner brands the organization's documents — logo, colours and
// contact details with a live preview — then gives one company its own branding from its sheet.

test.setTimeout(120_000)

const LOGO = {
  name: 'vento-homes-logo.png',
  mimeType: 'image/png',
  buffer: solidPng(600, 200, [20, 83, 45]),
}
const TOO_NARROW = {
  name: 'tiny-logo.png',
  mimeType: 'image/png',
  buffer: solidPng(120, 40, [20, 83, 45]),
}

test('the owner brands the documents, and the preview follows what they type', async ({
  signIn,
}) => {
  const page = await signIn('owner')
  await page.goto('/settings/branding')
  await expect(page.getByRole('heading', { name: 'Branding', level: 1 })).toBeVisible()
  const sheetPreview = page.frameLocator('iframe[title="Price sheet preview"]')
  await expect(sheetPreview.locator('body')).toBeVisible()

  // A logo under 400 px is refused with the rule; a wide one uploads.
  const picker = page.getByLabel('Choose file', { exact: true })
  await picker.setInputFiles(TOO_NARROW)
  await expect(page.getByText(/at least 400 px wide/).first()).toBeVisible()
  await picker.setInputFiles(LOGO)
  await expect(page.getByRole('button', { name: 'Replace' })).toBeVisible()

  // A mid grey too light for white text and too dark for ink prints a deeper shade, and says so.
  await page.getByLabel('Primary colour', { exact: true }).fill('#777777')
  await expect(
    page.getByText("We'll use a slightly deeper shade so text stays readable."),
  ).toBeVisible()
  await page.getByLabel('Primary colour', { exact: true }).fill('#14532D')
  await expect(page.getByText("We'll use a slightly deeper shade")).toHaveCount(0)

  // A wrong email is caught on blur, next to the field, and keeps what was typed.
  await page.getByLabel('Email', { exact: true }).fill('sales@')
  await page.getByLabel('Phone', { exact: true }).click()
  await expect(page.getByText('Enter an email address, like sales@yourcompany.ng')).toBeVisible()
  await page.getByLabel('Email', { exact: true }).fill('sales@ventohomes.example')
  await page.getByLabel('Phone', { exact: true }).fill('0801 234 5678')
  await page.getByLabel('Tagline', { exact: true }).fill('Homes built to last')

  // The preview is the real document, redrawn as they type.
  await expect(sheetPreview.getByText('Homes built to last')).toBeVisible()

  await page.getByRole('button', { name: 'Save branding' }).first().click()
  await expect(page.getByText('Branding saved. New documents use it.')).toBeVisible()

  // Saved: a reload shows it back.
  await page.reload()
  await expect(page.getByLabel('Tagline', { exact: true })).toHaveValue('Homes built to last')
  await expect(page.getByLabel('Primary colour', { exact: true })).toHaveValue('#14532D')
  await expect(page.getByRole('button', { name: 'Replace' })).toBeVisible()
})

test('a company gets its own branding from its sheet, and can go back to the organization’s', async ({
  signIn,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the Companies table is desktop')
  const page = await signIn('owner')
  await page.goto('/settings/companies')
  await page.getByRole('row').filter({ hasText: 'Victoria Gardens Dev. Ltd' }).first().click()
  const sheet = page.getByRole('dialog', { name: /Victoria Gardens Dev\. Ltd/ })
  await expect(sheet.getByText(/^Same as /)).toBeVisible()
  await sheet.getByRole('button', { name: 'Use its own branding' }).click()

  await expect(page).toHaveURL(/\/settings\/branding\?company=/)
  await expect(
    page.getByRole('heading', { name: 'Victoria Gardens Dev. Ltd branding', level: 1 }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Use its own branding' }).click()
  await page.getByLabel('Primary colour', { exact: true }).fill('#7C2D12')
  await page.getByRole('button', { name: 'Save branding' }).first().click()
  await expect(page.getByText('Branding saved. New documents use it.')).toBeVisible()

  // Back on its sheet it reads as its own.
  await page.getByRole('link', { name: 'Companies' }).first().click()
  await page.getByRole('row').filter({ hasText: 'Victoria Gardens Dev. Ltd' }).first().click()
  await expect(sheet.getByText('Uses its own logo and colours')).toBeVisible()
  await sheet.getByRole('button', { name: 'Edit its branding' }).click()

  // Going back to the organization's asks first.
  await page.getByRole('button', { name: /^Use .+'s branding$/ }).click()
  const confirm = page.getByRole('alertdialog')
  await confirm.getByRole('button', { name: /^Use .+'s branding$/ }).click()
  await expect(page.getByRole('button', { name: 'Use its own branding' })).toBeVisible()
})

test('an Auditor reads Branding and changes nothing', async ({ signIn }) => {
  const page = await signIn('auditor')
  await page.goto('/settings/branding')
  await expect(page.getByRole('heading', { name: 'Branding', level: 1 })).toBeVisible()
  await expect(page.getByText('Only owners and admins can change branding.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save branding' })).toHaveCount(0)
  await expect(page.getByLabel('Tagline', { exact: true })).not.toBeEditable()
  await expect(page.getByLabel('Choose file', { exact: true })).toHaveCount(0)
})

test('keyboard order on Branding follows the page: logo, colours, then contact details', async ({
  signIn,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Tab order is checked with a keyboard')
  const page = await signIn('owner')
  await page.goto('/settings/branding')
  await page.getByLabel('Primary colour', { exact: true }).focus()
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Pick the accent colour')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Accent colour', { exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Phone', { exact: true })).toBeFocused()
})
