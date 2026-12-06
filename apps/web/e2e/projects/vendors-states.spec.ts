import type { Page } from '@playwright/test'
import { setReleaseOverride, setRole } from '../support/fixtures'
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

// Projects slice 4 PR 3, the cases around the main vendors walk (vendors.spec.ts): the Archived
// chip and Restore, an empty search, the discard dialog, the registration sheet's refusals, and
// what each role sees. Dates count from the fixture's `today`, never the clock.

test.setTimeout(120_000)

const sheetOf = (page: Page, title: string) => page.getByRole('dialog', { name: title })
const NOT_A_CERTIFICATE = {
  name: 'notes.exe',
  mimeType: 'application/octet-stream',
  buffer: Buffer.from('MZ not a certificate'),
}

test.describe('finding vendors', () => {
  test('a search finds one vendor, a deep link keeps its filters, and Clear filters empties them', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openVendors(page, '?role=contractor&registration=expired')
    await expect(vendorLink(page, VENDORS.ikeja)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Expired', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.getByLabel('Search vendors').fill('piling')
    await expect(page).toHaveURL(/q=piling/)
    await expect(vendorLink(page, VENDORS.ikeja)).toBeVisible()
    await page.getByLabel('Search vendors').fill('bua')
    await expect(page.getByText('No vendors match these filters.')).toBeVisible()
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(page).not.toHaveURL(/q=|role=|registration=/)
    await expect(vendorLink(page, VENDORS.bua)).toBeVisible()
  })

  test('an archived vendor leaves the list, shows under Archived, and Restore brings it back', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openVendor(page, VENDORS.lekki)
    await page.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('menuitem', { name: 'Archive vendor' }).click()
    await expect(toastOf(page, `${VENDORS.lekki} archived`)).toBeVisible()
    await expect(page.getByText('Archived', { exact: true })).toBeVisible()
    // Archived is read-only: nothing to edit until it's restored.
    await expect(page.getByRole('button', { name: 'Edit vendor' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'More actions' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add registration' })).toHaveCount(0)

    await openVendors(page)
    await expect(vendorLink(page, VENDORS.lekki)).toHaveCount(0)
    await page.getByRole('button', { name: 'Archived', exact: true }).click()
    await expect(page).toHaveURL(/archived=true/)
    await expect(vendorLink(page, VENDORS.lekki)).toBeVisible()
    await expect(vendorLink(page, VENDORS.bua)).toHaveCount(0)
    await vendorLink(page, VENDORS.lekki).click()
    await page.getByRole('button', { name: 'Restore vendor' }).click()
    await expect(toastOf(page, `${VENDORS.lekki} restored`)).toBeVisible()
    await expect(page.getByRole('button', { name: 'More actions' })).toBeVisible()
  })

  test('says so when there is nothing archived, and a vendor in the address that does not exist', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openVendors(page, '?archived=true')
    await expect(page.getByText('No archived vendors.')).toBeVisible()
    await page.getByRole('button', { name: 'Show all vendors' }).click()
    await expect(vendorLink(page, VENDORS.bua)).toBeVisible()
    await page.goto('/vendors/0193a000-0000-7000-8000-0000000000ff')
    await expect(page.getByText('Vendor not found')).toBeVisible()
    await page.goto('/vendors/not-an-id')
    await expect(
      page.getByRole('heading', { name: 'Vendors and contractors', level: 1 }),
    ).toHaveCount(0)
  })
})

test.describe('the vendor sheet', () => {
  test('asks before discarding typed changes: Keep editing, then Discard changes', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openVendors(page)
    await addVendorButton(page).click()
    const sheet = sheetOf(page, 'Add vendor')
    await sheet.getByLabel('Name').fill('Ota Blocks Ltd')
    await sheet.getByRole('button', { name: 'Cancel' }).click()
    const ask = page.getByRole('alertdialog', { name: 'Discard your changes?' })
    await ask.getByRole('button', { name: 'Keep editing' }).click()
    await expect(sheet.getByLabel('Name')).toHaveValue('Ota Blocks Ltd')
    await sheet.getByRole('button', { name: 'Cancel' }).click()
    await ask.getByRole('button', { name: 'Discard changes' }).click()
    await expect(sheet).toBeHidden()
    await expect(page).not.toHaveURL(/sheet=/)
    await expect(vendorLink(page, 'Ota Blocks Ltd')).toHaveCount(0)
  })

  test('closes with Back when nothing was typed, and Esc asks first when something was', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openVendors(page)
    await addVendorButton(page).click()
    await expect(sheetOf(page, 'Add vendor')).toBeVisible()
    await page.goBack()
    await expect(sheetOf(page, 'Add vendor')).toBeHidden()
    await addVendorButton(page).click()
    await sheetOf(page, 'Add vendor').getByLabel('Name').fill('Ota')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('alertdialog', { name: 'Discard your changes?' })).toBeVisible()
  })

  test('refuses an RC number another vendor holds, with Open it, and caps trades at five', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openVendors(page)
    await addVendorButton(page).click()
    const sheet = sheetOf(page, 'Add vendor')
    await sheet.getByLabel('Name').fill('Ota Blocks Ltd')
    await sheet.getByRole('button', { name: 'Vendor', exact: true }).click()
    await sheet.getByRole('button', { name: 'Save vendor' }).click()
    await expect(sheet.getByText('Choose vendor, contractor or both')).toBeVisible()
    await sheet.getByRole('button', { name: 'Contractor', exact: true }).click()
    for (const trade of ['Cement and blocks', 'Steel', 'Aggregates', 'Roofing', 'Finishing']) {
      await sheet.getByRole('button', { name: trade }).click()
    }
    await expect(sheet.getByRole('button', { name: 'Electrical' })).toBeDisabled()
    await sheet.getByLabel('RC number').fill('RC 1029384')
    await sheet.getByRole('button', { name: 'Save vendor' }).click()
    await expect(sheet.getByText(/RC 1029384/).first()).toBeVisible()
    await sheet.getByRole('link', { name: 'Open it' }).click()
    await expect(page.getByRole('heading', { name: VENDORS.bua, level: 1 })).toBeVisible()
  })
})

test.describe('the registration sheet', () => {
  test('wants a name for an Other body, takes a past expiry with a warning, and refuses a wrong file type', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openVendor(page, VENDORS.roofing)
    await page.getByRole('button', { name: 'Add registration' }).click()
    const sheet = sheetOf(page, 'Add registration')
    await sheet.getByRole('radio', { name: 'Other' }).check()
    await sheet.getByLabel('Registration number').fill('N-221')
    await sheet.getByLabel('Expires on').fill(isoFrom(fixture.today, -3))
    await expect(sheet.getByText(/Already expired/)).toBeVisible()
    await sheet.getByLabel('Choose file', { exact: true }).setInputFiles(NOT_A_CERTIFICATE)
    await expect(sheet.getByText(/^notes\.exe/).first()).toBeVisible()
    await sheet.getByLabel('Choose file', { exact: true }).setInputFiles(SURVEY_PDF)
    await sheet.getByRole('button', { name: 'Save registration' }).click()
    await expect(sheet.getByText('Name the body, e.g. NIOB')).toBeVisible()
    await sheet.getByLabel('Name of the body').fill('NIOB')
    await sheet.getByRole('button', { name: 'Save registration' }).click()
    await expect(toastOf(page, 'NIOB registration added')).toBeVisible()
    await expect(
      page
        .getByRole('list', { name: 'Current registrations' })
        .getByText(`Expired ${dayFrom(fixture.today, -3)}`),
    ).toBeVisible()
    // The header badge dates it too, from the server's state.
    await expect(page.getByText(`NIOB expired ${dayFrom(fixture.today, -3)}`)).toBeVisible()
  })

  test('asks before throwing away a half-filled registration', async ({ signIn }) => {
    const page = await signIn('pm')
    await openVendor(page, VENDORS.roofing)
    await page.getByRole('button', { name: 'Add registration' }).click()
    const sheet = sheetOf(page, 'Add registration')
    await sheet.getByLabel('Registration number').fill('R.1')
    await sheet.getByRole('button', { name: 'Cancel' }).click()
    await page
      .getByRole('alertdialog', { name: 'Discard your changes?' })
      .getByRole('button', { name: 'Discard changes' })
      .click()
    await expect(sheet).toBeHidden()
  })

  test('a reason of two letters is too short to remove a registration', async ({ signIn }) => {
    const page = await signIn('pm')
    await openVendor(page, VENDORS.roofing)
    await page.getByRole('button', { name: 'More for COREN R.48213' }).click()
    await page.getByRole('menuitem', { name: 'Remove registration' }).click()
    const dialog = page.getByRole('alertdialog', { name: /^Remove COREN R\.48213/ })
    await dialog.getByLabel('Reason').fill('ab')
    await dialog.getByRole('button', { name: 'Remove registration' }).click()
    await expect(dialog.getByText('Say why, e.g. wrong certificate uploaded')).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('button', { name: 'More for COREN R.48213' })).toBeVisible()
  })
})

test.describe('who can do what', () => {
  test('Halima adds a vendor and then cannot change it, and a typed link to a sheet opens nothing', async ({
    signIn,
  }) => {
    const page = await signIn('engineer')
    await openVendors(page)
    await addVendorButton(page).click()
    const sheet = sheetOf(page, 'Add vendor')
    await sheet.getByLabel('Name').fill('Ota Blocks Ltd')
    await sheet.getByRole('button', { name: 'Cement and blocks' }).click()
    await sheet.getByRole('button', { name: 'Save vendor' }).click()
    await expect(toastOf(page, 'Ota Blocks Ltd added')).toBeVisible()
    await vendorLink(page, 'Ota Blocks Ltd').click()
    await expect(page.getByRole('heading', { name: 'Ota Blocks Ltd', level: 1 })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit vendor' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'More actions' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add registration' })).toHaveCount(0)
    await page.goto(`${page.url()}?sheet=registration`)
    await expect(page.getByRole('heading', { name: 'Ota Blocks Ltd', level: 1 })).toBeVisible()
    await expect(sheetOf(page, 'Add registration')).toHaveCount(0)
  })

  test('a viewer and finance read vendors without Add vendor or any edit control', async ({
    fixture,
    signIn,
  }) => {
    setRole(fixture.members.finance.email, 'viewer')
    const viewer = await signIn('finance')
    await openVendors(viewer)
    await expect(addVendorButton(viewer)).toHaveCount(0)
    await viewer.getByRole('button', { name: 'Expired', exact: true }).click()
    await vendorLink(viewer, VENDORS.ikeja).click()
    await expect(viewer.getByRole('region', { name: 'Registration expiry' })).toBeVisible()
    await expect(viewer.getByRole('button', { name: 'Add renewed certificate' })).toHaveCount(0)
    await expect(viewer.getByRole('button', { name: 'More actions' })).toHaveCount(0)
    await expect(viewer.getByRole('button', { name: 'View COREN certificate' })).toBeVisible()
  })

  test('the owner and an admin change vendors, and the sidebar lists Vendors after Material rates', async ({
    fixture,
    signIn,
    isMobile,
  }) => {
    // Phones have no sidebar: Vendors is in More there (the 375 px test below).
    test.skip(Boolean(isMobile), 'The sidebar is desktop only')
    setRole(fixture.members.landLegal.email, 'admin')
    for (const role of ['owner', 'landLegal'] as const) {
      const page = await signIn(role)
      await openVendor(page, VENDORS.bua)
      await expect(page.getByRole('button', { name: 'Edit vendor' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'More actions' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Add registration' })).toBeVisible()
      // The sidebar's names carry an "early access" tag, so compare by where each label starts.
      const items = await page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('link')
        .evaluateAll((links) => links.map((a) => (a.textContent ?? '').trim()))
      const at = (label: string) => items.findIndex((t) => t.startsWith(label))
      expect(at('Material rates')).toBeGreaterThan(0)
      expect(at('Vendors')).toBe(at('Material rates') + 1)
    }
  })

  test('a flag-off organization gets no profile address either', async ({ fixture, signIn }) => {
    await setReleaseOverride(fixture.organizationId, 'projects.procurement', 'off')
    const page = await signIn('pm')
    await page.goto('/vendors/0193a000-0000-7000-8000-000000000801')
    await expect(
      page.getByRole('heading', { name: 'Vendors and contractors', level: 1 }),
    ).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Vendors', exact: true })).toHaveCount(0)
  })
})

test('without costs, which procurement needs, Vendors is nowhere either', async ({
  fixture,
  signIn,
}) => {
  await setReleaseOverride(fixture.organizationId, 'projects.costs', 'off')
  const page = await signIn('pm')
  await expect(page.getByRole('link', { name: /^Vendors/ })).toHaveCount(0)
  await page.goto('/vendors')
  await expect(
    page.getByRole('heading', { name: 'Vendors and contractors', level: 1 }),
  ).toHaveCount(0)
})

test.describe('at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('Vendors is in More, and the sheets fit the screen', async ({ signIn }) => {
    const page = await signIn('pm')
    await page.goto('/')
    await page.getByRole('button', { name: 'More' }).click()
    await expect(page.getByRole('link', { name: 'Vendors' })).toBeVisible()
    await page.getByRole('link', { name: 'Vendors' }).click()
    await expect(
      page.getByRole('heading', { name: 'Vendors and contractors', level: 1 }),
    ).toBeVisible()
    await addVendorButton(page).click()
    await expect(sheetOf(page, 'Add vendor')).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
})
