import { join } from 'node:path'
import {
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test'
import { runFixture } from './fixtures'
import { toastOf } from './land'
import type { SalesFixture } from './sales'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Buyers and KYC e2e support (Sales slice 2). Every test gets its own organization: the sales
 * fixture plus the golden thread's six buyers through the real services (Adaeze, Chidi and Tunde
 * verified by Ngozi, Ifeoma pending (Grace saved her KYC), Bola Ade not collected, Ebube Holdings
 * flagged), and BUA Distributors Ltd as a vendor with a phone made fresh each run.
 */

export { expect, toastOf }

export type BuyersFixture = SalesFixture & {
  vendor: { id: string; name: string; phone: string }
}

export const BUYERS = {
  adaeze: 'Adaeze Okonkwo',
  chidi: 'Chidi Eze',
  ifeoma: 'Ifeoma Nnaji',
  tunde: 'Tunde Bakare',
  bola: 'Bola Ade',
  ebube: 'Ebube Holdings Ltd',
  // Payments slice 2: the Lekki Pearl buyer whose cash is held for AML review.
  kelechi: 'Kelechi Nwosu',
  // Sales slice 7 PR 5: Femi Adebayo's sale was defaulted; Yusuf Bello holds an offer.
  femi: 'Femi Adebayo',
  yusuf: 'Yusuf Bello',
} as const

/** A photo with the camera's GPS in it: the KYC sheet re-encodes it without. */
export const ID_PHOTO = join(import.meta.dirname, '..', 'fixtures', 'photos', 'site-gps.jpg')

type Role = keyof BuyersFixture['members']

export const test = base.extend<{
  fixture: BuyersFixture
  signIn: (role: Role) => Promise<Page>
}>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<BuyersFixture>('buyers'))
  },
  signIn: async ({ browser, fixture }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    await use(async (role) => {
      const context = await browser.newContext({ ...testInfo.project.use })
      contexts.push(context)
      const page = await context.newPage()
      await stubTiles(page)
      await signInAs(page, fixture.members[role], fixture.password)
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

export const sheetOf = (page: Page, title: string) => page.getByRole('dialog', { name: title })

/** The visible one of a pair (the header's button and the phone's sticky bar share a name). */
export const visibleButton = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole('button', { name }).locator('visible=true').first()

/** A buyer in the list: the table's link on desktop, the card on phones. */
export const buyerLink = (page: Page, name: string) =>
  page.getByRole('link', { name: new RegExp(`^${name}`) }).first()

/** Opens a buyer's page from Sales → Buyers. */
export async function openBuyer(page: Page, name: string) {
  await page.goto('/sales/buyers')
  await buyerLink(page, name).click()
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
}

/** "+234 803 000 4101" → the Nigerian code picked and "803 000 4101" typed. */
export async function fillPhone(sheet: Locator, code: string, national: string) {
  await sheet.getByLabel('Country code').selectOption(code)
  await sheet.getByLabel('Phone (WhatsApp)').fill(national)
  await sheet.getByLabel('Phone (WhatsApp)').blur()
}

export async function palette(page: Page, text: string) {
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  await page.getByPlaceholder('Type a page or action').fill(text)
}
