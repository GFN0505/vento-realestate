import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'
import { runFixture } from './fixtures'
import { SURVEY_PDF, toastOf } from './land'
import { signInAs } from './sign-in'
import type { SiteDiaryFixture } from './site-diary'
import { stubTiles } from './stub-tiles'

/*
 * Vendors and contractors e2e support (Projects slice 4 PR 3). Each test gets its own
 * organization: the site-diary fixture's people (Kunle the PM, Halima limited to Victoria
 * Gardens Phase 2) with the golden thread's six vendors, seeded through the real services. The
 * registrations count from the server's `today`, never the clock here: Lagos Roofing Co.'s COREN
 * is valid, Bayo Finishes' CORBON expires in 10 days, Ikeja Piling's COREN expired 60 days ago,
 * and Lekki Building Supplies has no TIN.
 */

export { expect, SURVEY_PDF, toastOf }

export type VendorsFixture = SiteDiaryFixture & { today: string }

export const VENDORS = {
  bua: 'BUA Distributors Ltd',
  steel: 'African Steel Mills',
  lekki: 'Lekki Building Supplies',
  roofing: 'Lagos Roofing Co.',
  bayo: 'Bayo Finishes Ltd',
  ikeja: 'Ikeja Piling Services',
} as const

type Role = keyof VendorsFixture['members']

type Fixtures = {
  fixture: VendorsFixture
  signIn: (role: Role) => Promise<Page>
}

export const test = base.extend<Fixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<VendorsFixture>('vendors'))
  },
  signIn: async ({ browser, fixture, viewport }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    await use(async (role) => {
      const context = await browser.newContext({
        ...testInfo.project.use,
        ...(viewport && { viewport }),
      })
      contexts.push(context)
      const page = await context.newPage()
      await stubTiles(page)
      const person = fixture.members[role]
      if (!person) throw new Error(`The vendors fixture has no ${role}`)
      await signInAs(page, person, fixture.password)
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

/** Opens the vendors list and waits for its heading and rows. */
export async function openVendors(page: Page, search = '') {
  await page.goto(`/vendors${search}`)
  await expect(
    page.getByRole('heading', { name: 'Vendors and contractors', level: 1 }),
  ).toBeVisible()
}

/** A vendor's link, from the table on desktop or its card on phones. */
export const vendorLink = (page: Page, name: string) =>
  page
    .getByRole('link', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) })
    .first()

/** Opens a vendor's page from the list. */
export async function openVendor(page: Page, name: string) {
  await openVendors(page, `?q=${encodeURIComponent(name)}`)
  await vendorLink(page, name).click()
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
}

/** Add vendor: the header's button on desktop, the sticky one on phones. */
export const addVendorButton = (page: Page) =>
  page.getByRole('button', { name: 'Add vendor' }).locator('visible=true').first()

/** "1 Oct 2026" for a day counted from the fixture's `today`. */
export function dayFrom(today: string, days: number): string {
  const d = new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000)
  const month = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ][d.getUTCMonth()]
  return `${d.getUTCDate()} ${month} ${d.getUTCFullYear()}`
}

/** "2027-03-31" for a day counted from the fixture's `today`. */
export const isoFrom = (today: string, days: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
