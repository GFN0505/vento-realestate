import {
  BUYERS,
  buyerLink,
  expect,
  fillPhone,
  openBuyer,
  palette,
  sheetOf,
  test,
  toastOf,
  visibleButton,
} from '../support/buyers'
import { notAskRow } from '../support/not-ask-row'

// J-SAL-09 Add a buyer (Sales slice 2): Grace adds a buyer abroad in two taps, the live duplicate
// check catches a vendor's phone and a buyer's email, Use existing adds the role, an owner
// archives with Undo, Contacts lists every role, and ⌘K opens Add buyer. Desktop and phone.

test.setTimeout(150_000)

test('Grace adds a buyer in the UK: the segment shows, and the buyer is saved and listed', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto('/sales/buyers')
  await expect(grace.getByRole('heading', { name: 'Buyers', level: 1 })).toBeVisible()
  await expect(grace.getByText(/9 buyers · 1 pending verification · 1 flagged/)).toBeVisible()

  // Add buyer (1).
  await visibleButton(grace, 'Add buyer').click()
  const sheet = sheetOf(grace, 'Add buyer')
  await sheet.getByLabel('Full name').fill('E2E Buyer')
  await fillPhone(sheet, 'GB', '07700 900 456')
  await sheet.getByLabel('Email (optional)').fill('e2e.buyer@example.com')
  await sheet.getByLabel('Country of residence').selectOption('GB')
  await expect(sheet.getByText('Diaspora · UK · usually pays in GBP')).toBeVisible()
  await sheet.getByLabel('City (optional)').fill('Leeds')

  // Save buyer (2).
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(toastOf(grace, 'E2E Buyer added as a buyer')).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(buyerLink(grace, 'E2E Buyer')).toBeVisible()

  await buyerLink(grace, 'E2E Buyer').click()
  await expect(grace.getByRole('heading', { name: 'E2E Buyer', level: 1 })).toBeVisible()
  await expect(
    grace.getByText(/\+44 7700 900 456 · e2e\.buyer@example\.com · \d\d:\d\d in Leeds/),
  ).toBeVisible()
  await expect(grace.getByText('Not collected')).toBeVisible()
})

test("a vendor's phone shows the duplicate panel; Create anyway asks why", async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto('/sales/buyers?sheet=add')
  const sheet = sheetOf(grace, 'Add buyer')
  await sheet.getByLabel('Full name').fill('Musa Bello')
  await fillPhone(sheet, 'NG', fixture.vendor.phone)
  await expect(
    sheet.getByText(`This phone number belongs to ${fixture.vendor.name} (vendor).`),
  ).toBeVisible()
  await expect(sheet.getByRole('button', { name: `Use ${fixture.vendor.name}` })).toBeVisible()
  await sheet.getByLabel('Country of residence').selectOption('NG')

  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(sheet.getByText(/This looks like someone you already have/)).toBeVisible()

  await sheet.getByRole('button', { name: 'Create anyway' }).click()
  await expect(sheet.getByLabel('Why?')).toBeFocused()
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(sheet.getByText('Say why this is a different person or company')).toBeVisible()
  await sheet.getByLabel('Why?').fill("Musa uses his employer's shop line")
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(toastOf(grace, 'Musa Bello added as a buyer')).toBeVisible()
})

test("a buyer's email offers Open, and Use existing adds the role to a vendor, keeping its details", async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto('/sales/buyers?sheet=add')
  let sheet = sheetOf(grace, 'Add buyer')
  await sheet.getByLabel('Email (optional)').fill('chidi.eze@example.com')
  await sheet.getByLabel('Email (optional)').blur()
  await expect(sheet.getByText(/^This email belongs to Chidi Eze \(buyer since /)).toBeVisible()
  await sheet.getByRole('link', { name: `Open ${BUYERS.chidi}` }).click()
  await expect(grace.getByRole('heading', { name: BUYERS.chidi, level: 1 })).toBeVisible()
  await expect(grace.getByText(/\d\d:\d\d in Manchester/)).toBeVisible()

  await grace.goto('/sales/buyers?sheet=add')
  sheet = sheetOf(grace, 'Add buyer')
  await sheet.getByLabel('Country of residence').selectOption('NG')
  await fillPhone(sheet, 'NG', fixture.vendor.phone)
  await sheet.getByRole('button', { name: `Use ${fixture.vendor.name}` }).click()
  await expect(toastOf(grace, `${fixture.vendor.name} added as a buyer`)).toBeVisible()
  await expect(grace.getByRole('heading', { name: fixture.vendor.name, level: 1 })).toBeVisible()
  await expect(grace.getByRole('heading', { name: 'Relationships' })).toBeVisible()
  await expect(grace.getByText('Subscriptions appear here once you sell to')).toBeVisible()
  await expect(grace.getByRole('link', { name: 'Open vendor' })).toBeVisible()
})

test('Grace edits a buyer; the owner archives one with Undo', async ({ signIn }) => {
  const grace = await signIn('sales')
  await openBuyer(grace, BUYERS.tunde)
  await visibleButton(grace, 'Edit buyer').click()
  const sheet = sheetOf(grace, 'Edit buyer')
  await expect(sheet.getByLabel('Full name')).toHaveValue(BUYERS.tunde)
  await sheet.getByLabel('City (optional)').fill('Ikeja GRA')
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(toastOf(grace, 'Buyer saved')).toBeVisible()
  await expect(grace.getByText('Ikeja GRA, Nigeria')).toBeVisible()
  // Sales can't archive buyers (sales.delete is the owner's and admins').
  await expect(grace.getByRole('button', { name: 'More actions' })).toHaveCount(0)

  const owner = await signIn('owner')
  await openBuyer(owner, BUYERS.tunde)
  await owner.getByRole('button', { name: 'More actions' }).click()
  await owner.getByRole('menuitem', { name: 'Archive buyer' }).click()
  await expect(toastOf(owner, `${BUYERS.tunde} archived as a buyer`)).toBeVisible()
  await expect(owner.getByText('Archived buyer')).toBeVisible()
  await owner.getByRole('button', { name: 'Undo' }).click()
  await expect(toastOf(owner, `${BUYERS.tunde} restored as a buyer`)).toBeVisible()
  await expect(owner.getByText('Archived buyer')).toBeHidden()
})

test('Contacts lists every role the viewer may see, by chip', async ({ fixture, signIn }) => {
  const grace = await signIn('sales')
  await grace.goto('/contacts')
  await expect(grace.getByRole('heading', { name: 'Contacts', level: 1 })).toBeVisible()
  await expect(buyerLink(grace, BUYERS.chidi)).toBeVisible()
  await expect(buyerLink(grace, fixture.vendor.name)).toBeVisible()

  await grace.getByRole('button', { name: 'Vendors', exact: true }).click()
  await expect(grace).toHaveURL(/role=vendor/)
  await expect(buyerLink(grace, fixture.vendor.name)).toBeVisible()
  await expect(buyerLink(grace, BUYERS.chidi)).toHaveCount(0)

  await grace.getByRole('button', { name: 'Buyers', exact: true }).click()
  await expect(buyerLink(grace, BUYERS.chidi)).toBeVisible()
  await grace.getByLabel('Search names, phones or emails').fill('no such person')
  await expect(grace.getByText('No contacts match these filters.')).toBeVisible()
  await grace.getByRole('button', { name: 'Clear filters' }).click()
  await expect(buyerLink(grace, BUYERS.chidi)).toBeVisible()
})

test('⌘K opens Add buyer and finds a buyer by name', async ({ signIn }) => {
  const grace = await signIn('sales')
  await grace.goto('/')
  await palette(grace, 'Add buyer')
  await grace.getByRole('option', { name: 'Add buyer' }).filter(notAskRow).click()
  await expect(sheetOf(grace, 'Add buyer')).toBeVisible()

  await grace.goto('/')
  await palette(grace, 'Chidi')
  await grace.getByRole('option', { name: 'Chidi Eze · Diaspora · UK' }).filter(notAskRow).click()
  await expect(grace.getByRole('heading', { name: BUYERS.chidi, level: 1 })).toBeVisible()
})
