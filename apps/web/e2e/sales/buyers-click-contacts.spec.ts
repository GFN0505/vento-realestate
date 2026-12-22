import type { BrowserContext, Page } from '@playwright/test'
import { buyerLink } from '../support/buyers'
import {
  addBuyer,
  BUYERS,
  contactIdOf,
  expect,
  expectNoSidewaysScroll,
  expectTapTarget,
  expectTheme,
  expireId,
  isPhone,
  test,
} from '../support/buyers-click'
import { createMemberFixture } from '../support/fixtures'
import { signInAs } from '../support/sign-in'

// Click-through: the Contacts directory and a contact's profile (Sales slice 2 PR 2), every
// control, at 375 px (mobile project) and 1280 px (desktop), light and dark.

test.setTimeout(240_000)
// A click that can't land (covered, off screen) fails in 20 seconds with its reason, not at the end.
test.use({ actionTimeout: 20_000 })

const SEARCH = 'Search names, phones or emails'

test('Contacts: search, role chips, clear, and the URL carry every filter', async ({
  fixture,
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await grace.goto('/contacts')
  await expect(grace.getByRole('heading', { name: 'Contacts', level: 1 })).toBeVisible()
  await expectNoSidewaysScroll(grace)

  // Every chip the viewer may see, All first.
  for (const chip of ['All', 'Buyers', 'Vendors', 'Contractors'])
    await expect(grace.getByRole('button', { name: chip, exact: true })).toBeVisible()

  // Search by name, phone digits, email.
  const search = grace.getByLabel(SEARCH)
  await search.fill('chidi')
  await expect(grace).toHaveURL(/q=chidi/)
  await expect(buyerLink(grace, BUYERS.chidi)).toBeVisible()
  await expect(buyerLink(grace, BUYERS.adaeze)).toHaveCount(0)
  await search.fill('adaeze.okonkwo@example.com')
  await expect(buyerLink(grace, BUYERS.adaeze)).toBeVisible()
  await expect(buyerLink(grace, BUYERS.chidi)).toHaveCount(0)
  await search.fill('')
  await expect(buyerLink(grace, BUYERS.chidi)).toBeVisible()

  // Role chips filter and combine with search.
  await grace.getByRole('button', { name: 'Vendors', exact: true }).click()
  await expect(buyerLink(grace, fixture.vendor.name)).toBeVisible()
  await expect(buyerLink(grace, BUYERS.chidi)).toHaveCount(0)
  await search.fill('zzz nobody')
  await expect(grace.getByText('No contacts match these filters.')).toBeVisible()
  await grace.getByRole('button', { name: 'Clear filters' }).click()
  await expect(grace).not.toHaveURL(/role=|q=/)
  await expect(search).toHaveValue('')
  await expect(buyerLink(grace, BUYERS.chidi)).toBeVisible()

  await grace.getByRole('button', { name: 'Contractors', exact: true }).click()
  await expect(grace.getByText('No contacts match these filters.')).toBeVisible()
  await grace.getByRole('button', { name: 'All', exact: true }).click()
  await expect(buyerLink(grace, BUYERS.adaeze)).toBeVisible()

  // A deep link keeps the filter after a reload.
  await grace.goto('/contacts?role=vendor')
  await expect(grace.getByRole('button', { name: 'Vendors', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

test('Contacts: a row opens the profile; Back returns to the list', async ({ signInAt }) => {
  const grace = await signInAt('sales')
  await grace.goto('/contacts')
  await buyerLink(grace, BUYERS.chidi).click()
  await expect(grace.getByRole('heading', { name: BUYERS.chidi, level: 1 })).toBeVisible()
  await grace.getByRole('link', { name: 'Contacts', exact: true }).click()
  await expect(grace.getByRole('heading', { name: 'Contacts', level: 1 })).toBeVisible()
  await grace.goBack()
  await expect(grace.getByRole('heading', { name: BUYERS.chidi, level: 1 })).toBeVisible()
})

test('Contacts: 51 more contacts page by fifty, Previous and Next, and a page past the end snaps back', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await grace.goto('/contacts')
  await grace.evaluate(async () => {
    const make = (i: number) =>
      fetch('/rpc/sales/buyers/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          json: {
            kind: 'individual',
            name: `Pager Buyer ${String(i).padStart(2, '0')}`,
            phone: `+23481${String(10000000 + i)}`,
            country: 'NG',
          },
        }),
      })
    for (let i = 0; i < 50; i++) await make(i)
  })
  await grace.goto('/contacts')
  await expect(grace.getByText(/^1–50 of (5[1-9]|[6-9]\d)$/)).toBeVisible()
  await expect(grace.getByRole('button', { name: 'Previous' })).toBeDisabled()
  await grace.getByRole('button', { name: 'Next' }).click()
  await expect(grace).toHaveURL(/page=2/)
  await expect(grace.getByText(/^51–(5[1-9]|[6-9]\d) of (5[1-9]|[6-9]\d)$/)).toBeVisible()
  await expect(grace.getByRole('button', { name: 'Next' })).toBeDisabled()
  await grace.getByRole('button', { name: 'Previous' }).click()
  await expect(grace.getByText(/^1–50 of /)).toBeVisible()
  await expectNoSidewaysScroll(grace)

  // A page far past the end shows the first page again.
  await grace.goto('/contacts?page=9')
  await expect(grace.getByText(/^1–50 of /)).toBeVisible()
  await expect(grace).not.toHaveURL(/page=9/)
})

test('Contacts: the empty directory says so and offers Add buyer; the Buyers list has its own empty state', async ({
  browser,
}, testInfo) => {
  const owner = createMemberFixture()
  const context: BrowserContext = await browser.newContext({ ...testInfo.project.use })
  const page = await context.newPage()
  await page.setViewportSize(
    isPhone(testInfo) ? { width: 375, height: 812 } : { width: 1280, height: 800 },
  )
  await signInAs(page, owner, owner.password)
  await page.goto('/contacts')
  await expect(
    page.getByText('No contacts yet. Buyers and vendors you add appear here.'),
  ).toBeVisible()
  await page.getByRole('link', { name: 'Add buyer' }).click()
  await expect(page.getByRole('dialog', { name: 'Add buyer' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Add buyer' })).toBeHidden()

  await page.goto('/sales/buyers')
  await expect(
    page.getByText('No buyers yet. Add the people and companies who buy your units.'),
  ).toBeVisible()
  await expectNoSidewaysScroll(page)
  await context.close()
})

async function cardOf(page: Page) {
  const card = page.getByRole('region', { name: 'KYC' })
  await expect(card).toBeVisible()
  return card
}

test('Profile KYC card in every status shows the right badge, words and buttons for Ngozi', async ({
  fixture,
  signInAt,
}) => {
  const ngozi = await signInAt('landLegal')
  await ngozi.goto('/sales/buyers')
  const chidi = await contactIdOf(ngozi, BUYERS.chidi)
  const ifeoma = await contactIdOf(ngozi, BUYERS.ifeoma)
  expect(fixture.vendor.id).toBeTruthy()

  // Not collected.
  await ngozi
    .getByRole('link', { name: new RegExp(`^${BUYERS.bola}`) })
    .first()
    .click()
  let card = await cardOf(ngozi)
  await expect(card.getByText('Not collected')).toBeVisible()
  await expect(card.getByText('No KYC details yet. Add them before the buyer signs.')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Add KYC' })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Verify KYC' })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Flag' })).toHaveCount(0)

  // Pending.
  await ngozi.goto(`/contacts/${ifeoma}`)
  card = await cardOf(ngozi)
  await expect(card.getByText('Pending verification')).toBeVisible()
  await expect(card.getByText(/^Passport •••••\d{4} · expires /)).toBeVisible()
  await expect(card.getByText('Issued by')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Verify KYC' })).toBeEnabled()
  await expect(card.getByRole('button', { name: 'Flag' })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Edit KYC' })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Download id scan' })).toBeVisible()

  // Verified.
  await ngozi.goto(`/contacts/${chidi}`)
  card = await cardOf(ngozi)
  await expect(card.getByText('Verified', { exact: true })).toBeVisible()
  await expect(card.getByText(/^Verified by Ngozi Adeyemi, /)).toBeVisible()
  await expect(card.getByRole('button', { name: 'Verify KYC' })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Flag' })).toBeVisible()

  // Flagged (the company: a director, the CAC certificate and the flag's note).
  await ngozi.goto('/sales/buyers?kyc=flagged')
  await ngozi
    .getByRole('link', { name: new RegExp(`^${BUYERS.ebube}`) })
    .first()
    .click()
  card = await cardOf(ngozi)
  await expect(card.getByText('Flagged', { exact: true })).toBeVisible()
  await expect(card.getByText('Director', { exact: true })).toBeVisible()
  await expect(card.getByText('Ebube Nwosu')).toBeVisible()
  await expect(card.getByText(/^Flagged by /)).toBeVisible()
  await expect(card.getByText(/Name on the CAC certificate doesn't match/)).toBeVisible()
  await expect(card.getByText('CAC certificate', { exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Flag' })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Verify KYC' })).toBeEnabled()
})

test('Profile KYC card: an expired ID shows the rose outline over pending and verified, and blocks Verify', async ({
  signInAt,
}) => {
  const ngozi = await signInAt('landLegal')
  await ngozi.goto('/sales/buyers')
  const ifeoma = await contactIdOf(ngozi, BUYERS.ifeoma)
  const chidi = await contactIdOf(ngozi, BUYERS.chidi)
  expireId(ifeoma)
  expireId(chidi)

  await ngozi.goto(`/contacts/${ifeoma}`)
  const card = await cardOf(ngozi)
  await expect(card.getByText('Expired ID')).toBeVisible()
  await expect(card.getByText(/expired 31 Jan 2024/)).toBeVisible()
  // UI review: no Verify KYC button, only the server's reason.
  await expect(card.getByRole('button', { name: 'Verify KYC' })).toHaveCount(0)
  await expect(
    card.getByText(/Ifeoma's passport expired on 31 Jan\w* 2024\. Add the new one\./),
  ).toBeVisible()

  await ngozi.goto(`/contacts/${chidi}`)
  await expect((await cardOf(ngozi)).getByText('Expired ID')).toBeVisible()

  // The list's chip finds both.
  await ngozi.goto('/sales/buyers?kyc=expired')
  await expect(buyerLink(ngozi, BUYERS.ifeoma)).toBeVisible()
  await expect(buyerLink(ngozi, BUYERS.chidi)).toBeVisible()
  await expect(buyerLink(ngozi, BUYERS.adaeze)).toHaveCount(0)
})

for (const theme of ['light', 'dark'] as const) {
  test(`Profile: the page, the KYC card and its buttons fit and are tappable (${theme})`, async ({
    signInAt,
  }, testInfo) => {
    const ngozi = await signInAt('landLegal', theme)
    await ngozi.goto('/sales/buyers')
    await buyerLink(ngozi, BUYERS.ifeoma).click()
    await expectTheme(ngozi, theme)
    const card = await cardOf(ngozi)
    await expectNoSidewaysScroll(ngozi)
    if (isPhone(testInfo)) {
      for (const name of ['Verify KYC', 'Flag', 'Edit KYC'])
        await expectTapTarget(card.getByRole('button', { name }))
      for (const name of ['WhatsApp', 'Call'])
        await expectTapTarget(ngozi.getByRole('link', { name }))
    }
    await expect(ngozi.getByRole('heading', { name: 'Relationships' })).toBeVisible()
    await expect(ngozi.getByRole('heading', { name: 'Activity' })).toBeVisible()
  })
}

test('Profile: WhatsApp and Call use the phone, Edit buyer opens the sheet, Back from a sheet closes it', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await grace.goto('/sales/buyers')
  await buyerLink(grace, BUYERS.chidi).click()
  await expect(grace.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
    'href',
    /^https:\/\/wa\.me\/44\d+$/,
  )
  await expect(grace.getByRole('link', { name: 'Call' })).toHaveAttribute('href', /^tel:\+44/)
  await grace.getByRole('button', { name: 'Edit buyer' }).click()
  await expect(grace.getByRole('dialog', { name: 'Edit buyer' })).toBeVisible()
  await grace.goBack()
  await expect(grace.getByRole('dialog', { name: 'Edit buyer' })).toBeHidden()
  await expect(grace.getByRole('heading', { name: BUYERS.chidi, level: 1 })).toBeVisible()
})

test('Profile: an unknown or malformed contact id says Contact not found', async ({ signInAt }) => {
  const grace = await signInAt('sales')
  await grace.goto('/contacts/0198c4a0-0000-7000-8000-000000000000')
  await expect(grace.getByText('Contact not found')).toBeVisible()
  await expectNoSidewaysScroll(grace)
})

test('Profile: a contact made by a second API call shows up in Contacts at once', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await grace.goto('/contacts')
  await addBuyer(grace, { name: 'Late Arrival', phone: '+2348120001111' })
  await grace.reload()
  await expect(buyerLink(grace, 'Late Arrival')).toBeVisible()
})
