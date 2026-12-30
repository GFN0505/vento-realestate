import {
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test'
import { runFixture } from './fixtures'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Paystack's e2e support (Finance slice 11), on the `paystack` fixture
 * (apps/api/src/test/e2e-paystack.ts). The API runs the fake Paystack, where words in the key
 * script it: rejected, novas (no virtual accounts), slow, limit3 and other (another account).
 */

type Company = { id: string; name: string }
type Person = { email: string; name: string; totpSecret?: string }

export type PaystackFixture = {
  organizationId: string
  password: string
  entities: Record<'victoria' | 'parkview' | 'lekki', Company>
  members: Record<'owner' | 'finance' | 'sales' | 'viewer' | 'oneCompany', Person>
  paystack: { ikoyi: Company; sales: Record<string, string> }
}

export type Role = keyof PaystackFixture['members']

/** A test key ending in `a91c`; `tag` scripts the fake. */
export const key = (tag = 'e2efake') => `sk_test_${tag}${'0'.repeat(24)}a91c`

export const test = base.extend<{
  fixture: PaystackFixture
  signIn: (role: Role, from?: PaystackFixture) => Promise<Page>
}>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<PaystackFixture>('paystack'))
  },
  signIn: async ({ browser, fixture }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    await use(async (role) => {
      const context = await browser.newContext({
        ...testInfo.project.use,
        permissions: ['clipboard-read', 'clipboard-write'],
      })
      contexts.push(context)
      const page = await context.newPage()
      if (testInfo.project.name === 'mobile')
        await page.setViewportSize({ width: 375, height: 812 })
      await stubTiles(page)
      await signInAs(page, fixture.members[role], fixture.password)
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

export { expect }

/** A state the screens can't reach with the fake (flags, a crowd of buyers, no rule). */
export const state = (fixture: PaystackFixture, ...args: string[]) =>
  runFixture<Record<string, unknown>>('paystack-state', fixture.organizationId, ...args)

export async function openIntegrations(page: Page, query = '') {
  await page.goto(`/settings/integrations${query}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Integrations' })).toBeVisible()
}

/** One company's card: the section headed "Paystack" that names it. */
export const card = (page: Page, company: string) =>
  page.getByRole('region', { name: 'Paystack' }).filter({ hasText: company })

export const connectSheet = (page: Page) =>
  page.getByRole('dialog', { name: /^(Connect Paystack|Change keys)$/ })

export const panel = (page: Page) => page.getByRole('dialog', { name: "Buyers' accounts" })

export const toast = (page: Page, text: string | RegExp) =>
  page.locator('[data-sonner-toast]').filter({ hasText: text }).first()

export const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText())

/** Nothing scrolls sideways, and the dialog (if any) stays inside the screen. */
export async function fits(page: Page, dialog?: Locator) {
  const width = page.viewportSize()?.width ?? 0
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width)
  if (!dialog) return
  await expect
    .poll(async () => {
      const box = await dialog.boundingBox()
      return box ? Math.ceil(box.x + box.width) : Number.POSITIVE_INFINITY
    })
    .toBeLessThanOrEqual(width)
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
}

/** Types the key into the open connect sheet and presses Test connection. */
export async function testKeyIn(page: Page, value: string, settlesTo?: string) {
  const sheet = connectSheet(page)
  await sheet
    .getByRole('textbox', { name: 'Secret key' })
    .or(sheet.locator('input[name="paystack-secret-key"]'))
    .first()
    .fill(value)
  if (settlesTo) {
    const select = sheet.getByLabel('Settles to')
    const option = await select.locator('option', { hasText: settlesTo }).getAttribute('value')
    await select.selectOption(option ?? '')
  }
  await sheet.getByRole('button', { name: /^(Test connection|Try again)$/ }).click()
}
