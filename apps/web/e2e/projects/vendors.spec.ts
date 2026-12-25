import type { Page } from '@playwright/test'
import { setReleaseOverride, setRole } from '../support/fixtures'
import { notAskRow } from '../support/not-ask-row'
import { rpc } from '../support/site-diary-feed'
import {
  addVendorButton,
  dayFrom,
  expect,
  isoFrom,
  openVendor,
  openVendors,
  SURVEY_PDF,
  test,
  toastOf,
  VENDORS,
  vendorLink,
} from '../support/vendors'

// Projects slice 4 PR 3: vendors and contractors. The list's chips and search, Add vendor (and
// a name that's taken), Edit vendor, registrations (renew an expired one with a certificate,
// remove a wrong one with a reason), Archive with Undo, who sees what, ⌘K, Add quote's vendor
// picker, and the flag. Dates count from the fixture's `today`, never the clock.

test.setTimeout(120_000)

const sheetOf = (page: Page, title: string) => page.getByRole('dialog', { name: title })

async function palette(page: Page, text: string) {
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  await page.getByPlaceholder('Type a page or action').fill(text)
}

test('lists vendors with their registrations, by chip and by search', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await openVendors(page)
  await expect(
    page.getByText('6 vendors · 1 with a registration expiring in 30 days · 1 with one expired'),
  ).toBeVisible()
  await expect(page.getByText(`Expires ${dayFrom(fixture.today, 10)}`)).toBeVisible()
  await expect(page.getByText(`Expired ${dayFrom(fixture.today, -60)}`)).toBeVisible()
  // No vendor has purchase orders yet: the score is a dash, explained once under the list.
  await expect(
    page.getByText(
      'Scores show once a vendor has 3 purchase orders with deliveries on your projects.',
    ),
  ).toBeVisible()

  await page.getByRole('button', { name: 'Contractors', exact: true }).click()
  await expect(page).toHaveURL(/role=contractor/)
  await expect(vendorLink(page, VENDORS.bayo)).toBeVisible()
  await expect(vendorLink(page, VENDORS.bua)).toHaveCount(0)

  await page.getByRole('button', { name: 'Expired', exact: true }).click()
  await expect(vendorLink(page, VENDORS.ikeja)).toBeVisible()
  await expect(vendorLink(page, VENDORS.bayo)).toHaveCount(0)

  await page.getByLabel('Search vendors').fill('no such vendor')
  await expect(page.getByText('No vendors match these filters.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(vendorLink(page, VENDORS.bua)).toBeVisible()

  await vendorLink(page, VENDORS.bua).click()
  await expect(page.getByRole('heading', { name: VENDORS.bua, level: 1 })).toBeVisible()
  await expect(page.getByText(/RC 1029384 · TIN 20417765-0001 · VAT registered/)).toBeVisible()
})

test('adds a vendor, refuses a name already taken with Open it, and takes no TIN for a person', async ({
  signIn,
}) => {
  const page = await signIn('pm')
  await openVendors(page)
  await addVendorButton(page).click()
  let sheet = sheetOf(page, 'Add vendor')
  await sheet.getByRole('button', { name: 'Save vendor' }).click()
  await expect(sheet.getByText('Enter a name of at least 2 characters')).toBeVisible()
  await expect(sheet.getByText('Choose at least one trade')).toBeVisible()

  await sheet.getByLabel('Name').fill('Ota Blocks Ltd')
  await sheet.getByRole('button', { name: 'Cement and blocks' }).click()
  await sheet.getByLabel('Phone').fill('0803 555 0101')
  await sheet.getByRole('button', { name: 'Save vendor' }).click()
  await expect(toastOf(page, 'Ota Blocks Ltd added')).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(vendorLink(page, 'Ota Blocks Ltd')).toBeVisible()

  await addVendorButton(page).click()
  sheet = sheetOf(page, 'Add vendor')
  await sheet.getByLabel('TIN').fill('20417765-0009')
  await sheet.getByRole('radio', { name: 'Person' }).check()
  await expect(sheet.getByLabel('TIN')).toBeDisabled()
  await expect(sheet.getByText(/Leave TIN blank for a person/)).toBeVisible()
  await sheet.getByRole('radio', { name: 'Company' }).check()
  // The TIN typed for the company is still there.
  await expect(sheet.getByLabel('TIN')).toHaveValue('20417765-0009')
  await sheet.getByLabel('Name').fill('bua distributors ltd')
  await sheet.getByRole('button', { name: 'Steel' }).click()
  await sheet.getByRole('button', { name: 'Save vendor' }).click()
  await expect(sheet.getByText(`There's already a vendor called ${VENDORS.bua}.`)).toBeVisible()
  await sheet.getByRole('link', { name: 'Open it' }).click()
  await expect(page.getByRole('heading', { name: VENDORS.bua, level: 1 })).toBeVisible()
})

test('edits a vendor, asking before throwing away changes', async ({ signIn }) => {
  const page = await signIn('pm')
  await openVendor(page, VENDORS.bua)
  await page.getByRole('button', { name: 'Edit vendor' }).click()
  const sheet = sheetOf(page, 'Edit vendor')
  await sheet.getByLabel('Payment terms').fill('14 days after delivery')
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  const discard = page.getByRole('alertdialog', { name: 'Discard your changes?' })
  await discard.getByRole('button', { name: 'Keep editing' }).click()
  await expect(sheet.getByLabel('Payment terms')).toHaveValue('14 days after delivery')
  await sheet.getByRole('button', { name: 'Save vendor' }).click()
  await expect(toastOf(page, 'Vendor saved')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Details' })).toContainText(
    '14 days after delivery',
  )
})

test('renews an expired registration with its certificate', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await openVendor(page, VENDORS.ikeja)
  const banner = page.getByRole('region', { name: 'Registration expiry' })
  await expect(banner).toContainText(
    `COREN registration expired on ${dayFrom(fixture.today, -60)}.`,
  )
  await banner.getByRole('button', { name: 'Add renewed certificate' }).click()

  const sheet = sheetOf(page, 'Add renewed certificate')
  await expect(sheet.getByRole('radio', { name: 'COREN' })).toBeChecked()
  await sheet.getByRole('button', { name: 'Save registration' }).click()
  await expect(sheet.getByText('Enter the registration number')).toBeVisible()
  await expect(sheet.getByText('Add the certificate, a PDF or a photo')).toBeVisible()
  await sheet.getByLabel('Registration number').fill('R.30577')
  await sheet.getByLabel('Expires on').fill(isoFrom(fixture.today, 365))
  await sheet.getByLabel('Choose file', { exact: true }).setInputFiles(SURVEY_PDF)
  await sheet.getByRole('button', { name: 'Save registration' }).click()

  await expect(toastOf(page, 'COREN registration added')).toBeVisible()
  await expect(banner).toBeHidden()
  await expect(page.getByText(`Expires ${dayFrom(fixture.today, 365)}`)).toBeVisible()
  await page.getByRole('button', { name: 'History (1)' }).click()
  await expect(page.getByRole('list', { name: 'Registration history' })).toContainText('renewed')
})

test('removes a wrong registration with a reason', async ({ signIn }) => {
  const page = await signIn('pm')
  await openVendor(page, VENDORS.roofing)
  await page.getByRole('button', { name: 'More for COREN R.48213' }).click()
  await page.getByRole('menuitem', { name: 'Remove registration' }).click()
  const dialog = page.getByRole('alertdialog', { name: /^Remove COREN R\.48213/ })
  await dialog.getByRole('button', { name: 'Remove registration' }).click()
  await expect(dialog.getByText('Say why, e.g. wrong certificate uploaded')).toBeVisible()
  await dialog.getByLabel('Reason').fill('Wrong certificate uploaded')
  await dialog.getByRole('button', { name: 'Remove registration' }).click()

  await expect(toastOf(page, 'COREN registration removed')).toBeVisible()
  await expect(page.getByText(/No registration on record/)).toBeVisible()
  await page.getByRole('button', { name: 'History (1)' }).click()
  await expect(page.getByRole('list', { name: 'Registration history' })).toContainText(
    'Wrong certificate uploaded',
  )
})

test('archives a vendor with Undo, and shows No TIN for a company without one', async ({
  signIn,
}) => {
  const page = await signIn('pm')
  await openVendor(page, VENDORS.lekki)
  await expect(page.getByText('No TIN')).toBeVisible()
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Archive vendor' }).click()
  await expect(toastOf(page, `${VENDORS.lekki} archived`)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Restore vendor' })).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(toastOf(page, `${VENDORS.lekki} restored`)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Restore vendor' })).toBeHidden()
})

test('Halima reads vendors and their certificates, adds one, but changes none', async ({
  signIn,
}) => {
  const page = await signIn('engineer')
  await openVendors(page)
  await addVendorButton(page).click()
  const sheet = sheetOf(page, 'Add vendor')
  await sheet.getByLabel('Name').fill('Ilupeju Glass Ltd')
  await sheet.getByRole('button', { name: 'Glazing' }).click()
  await sheet.getByRole('button', { name: 'Save vendor' }).click()
  await expect(toastOf(page, 'Ilupeju Glass Ltd added')).toBeVisible()
  await expect(vendorLink(page, 'Ilupeju Glass Ltd')).toBeVisible()
  await vendorLink(page, VENDORS.roofing).click()
  await expect(page.getByRole('heading', { name: VENDORS.roofing, level: 1 })).toBeVisible()
  await expect(page.getByRole('button', { name: 'View COREN certificate' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit vendor' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'More actions' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add registration' })).toHaveCount(0)
  // A typed link to the sheet opens nothing.
  await page.goto(`${page.url()}?sheet=edit`)
  await expect(page.getByRole('heading', { name: VENDORS.roofing, level: 1 })).toBeVisible()
  await expect(sheetOf(page, 'Edit vendor')).toHaveCount(0)
})

test('finds a vendor and Add vendor from ⌘K', async ({ signIn }) => {
  const page = await signIn('pm')
  await palette(page, 'Vendors')
  await page
    .getByRole('option', { name: /^Go to Vendors/ })
    .filter(notAskRow)
    .click()
  await expect(
    page.getByRole('heading', { name: 'Vendors and contractors', level: 1 }),
  ).toBeVisible()

  await palette(page, 'BUA')
  await page
    .getByRole('option', { name: new RegExp(VENDORS.bua) })
    .filter(notAskRow)
    .click()
  await expect(page.getByRole('heading', { name: VENDORS.bua, level: 1 })).toBeVisible()

  await palette(page, 'Add vendor')
  await page
    .getByRole('option', { name: /^Add vendor/ })
    .filter(notAskRow)
    .click()
  await expect(sheetOf(page, 'Add vendor')).toBeVisible()
})

type RateRow = { supplierName: string | null; vendor: { id: string; name: string } | null }

/** The material's latest rates, newest first, as the API keeps them. */
async function latestRates(page: Page, material: string): Promise<RateRow[]> {
  const options = await rpc<{ items: { id: string; name: string }[] }>(
    page,
    'projects/materials/options',
    { search: material, page: 1, pageSize: 5 },
  )
  const id = options.items.find((m) => m.name === material)?.id
  if (!id) throw new Error(`No material called ${material}`)
  const rates = await rpc<{ items: RateRow[] }>(page, 'projects/rates/list', {
    materialId: id,
    page: 1,
    pageSize: 5,
  })
  return rates.items
}

async function quote(page: Page, rate: string) {
  await page.goto('/material-rates?sheet=quote')
  const sheet = sheetOf(page, 'Add quote')
  await sheet.getByLabel('Material', { exact: true }).fill('Cement')
  await sheet.getByRole('button', { name: /^Cement 42\.5R/ }).click()
  await sheet.getByLabel('Rate per bag').fill(rate)
  return sheet
}

test("Add quote takes a vendor from the list, or a supplier's name as typed", async ({
  signIn,
}) => {
  const page = await signIn('pm')
  let sheet = await quote(page, '9700')
  await sheet.getByLabel('Supplier').fill('Lekki Build')
  await sheet
    .getByRole('list', { name: 'Vendors found' })
    .getByRole('button', { name: VENDORS.lekki })
    .click()
  await expect(sheet.getByText(`${VENDORS.lekki} · Vendor`)).toBeVisible()
  await sheet.getByRole('button', { name: 'Save quote' }).click()
  await expect(toastOf(page, 'Quote saved · Cement 42.5R ₦9,700')).toBeVisible()
  let [latest] = await latestRates(page, 'Cement 42.5R')
  expect(latest).toMatchObject({ supplierName: VENDORS.lekki, vendor: { name: VENDORS.lekki } })

  // A supplier who isn't on the vendors list stays typed, with no vendor.
  sheet = await quote(page, '9650')
  await sheet.getByLabel('Supplier').fill('Roadside Cement Depot')
  await expect(sheet.getByText("No vendor called that. It's saved as typed.")).toBeVisible()
  await sheet.getByRole('button', { name: 'Save quote' }).click()
  await expect(toastOf(page, 'Quote saved · Cement 42.5R ₦9,650')).toBeVisible()
  ;[latest] = await latestRates(page, 'Cement 42.5R')
  expect(latest).toMatchObject({ supplierName: 'Roadside Cement Depot', vendor: null })
})

test.describe('who sees Vendors', () => {
  test('a member without Projects has no Vendors and cannot open it', async ({
    fixture,
    signIn,
  }) => {
    setRole(fixture.members.finance.email, 'hr')
    const page = await signIn('finance')
    await expect(page.getByRole('link', { name: 'Vendors' })).toHaveCount(0)
    await page.goto('/vendors')
    await expect(
      page.getByRole('heading', { name: 'Vendors and contractors', level: 1 }),
    ).toHaveCount(0)
  })

  test('without procurement, Vendors is nowhere and Add quote takes a typed supplier', async ({
    fixture,
    signIn,
  }) => {
    await setReleaseOverride(fixture.organizationId, 'projects.procurement', 'off')
    const page = await signIn('pm')
    await expect(page.getByRole('link', { name: 'Vendors' })).toHaveCount(0)
    await page.goto('/vendors')
    await expect(
      page.getByRole('heading', { name: 'Vendors and contractors', level: 1 }),
    ).toHaveCount(0)
    await page.goto('/material-rates')
    await palette(page, 'Vendors')
    await expect(
      page.getByRole('option', { name: /^Go to Vendors/ }).filter(notAskRow),
    ).toHaveCount(0)
    await expect(page.getByRole('option', { name: /^Add vendor/ }).filter(notAskRow)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.goto('/material-rates?sheet=quote')
    const sheet = sheetOf(page, 'Add quote')
    await expect(sheet.getByText("Leave blank for a price you've checked yourself.")).toBeVisible()
    await expect(sheet.getByText(/Pick a vendor/)).toHaveCount(0)
  })
})

test.describe('at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('the list is cards with a sticky Add vendor, and nothing scrolls sideways', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openVendors(page)
    await expect(page.getByRole('list', { name: 'Vendors and contractors' })).toBeVisible()
    await expect(addVendorButton(page)).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await vendorLink(page, VENDORS.bayo).click()
    await expect(page.getByRole('heading', { name: VENDORS.bayo, level: 1 })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Registration expiry' })).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
})
