import {
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test'
import { runFixture } from './fixtures'
import { toastOf } from './land'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * FX rates' e2e support (Finance slice 7 PR 3), on the `fx-rates` fixture: the receipts world
 * (Chidi Eze's pound sale on Parkview B-02 still offered, the companies' bank accounts) with no
 * rates, Aisha Bello (Finance), Kemi Ade (Accounting view only) and Ifeanyi Okafor (Finance,
 * Victoria Gardens only). `many: true` adds 55 old manual euro rates for the pages. Each test
 * gets its own organization. Phones are 375 px wide.
 */

export { expect, toastOf }

type Person = { email: string; name: string; totpSecret?: string }
type Role = 'finance' | 'owner' | 'reader' | 'oneCompany'

export type FxFixture = {
  organizationId: string
  password: string
  members: Record<Role, Person>
}

export const test = base.extend<{
  many: boolean
  fixture: FxFixture
  signIn: (role: Role) => Promise<Page>
}>({
  many: [false, { option: true }],
  fixture: async ({ many }, use) => {
    await use(runFixture<FxFixture>('fx-rates', ...(many ? ['many'] : [])))
  },
  signIn: async ({ browser, fixture }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    await use(async (role) => {
      const context = await browser.newContext({ ...testInfo.project.use })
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

export const FX = '/finance/accounting/fx-rates'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Today in Lagos, "2026-12-28". */
export const lagosToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())

/** "2026-12-28" → "28 Dec 2026". */
export function dayText(iso: string) {
  const [y, m, d] = iso.split('-')
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`
}

export async function openFx(page: Page, query = '') {
  await page.goto(`${FX}${query ? `?${query}` : ''}`)
  // A sheet from the address hides the page behind it from the accessibility tree.
  if (query.includes('sheet=')) return
  await expect(page.getByRole('heading', { level: 1, name: 'FX rates' })).toBeVisible()
}

export const addSheet = (page: Page) => page.getByRole('dialog', { name: 'Add rate' })
export const correctSheet = (page: Page) => page.getByRole('dialog', { name: /^Correct the / })
export const withdrawSheet = (page: Page) => page.getByRole('dialog', { name: /^Withdraw the / })
export const strip = (page: Page) => page.getByRole('list', { name: 'Rates offered today' })

/** The header's Add rate (the empty state has one too). */
export const addButton = (page: Page) =>
  page.getByRole('main').getByRole('button', { name: 'Add rate', exact: true }).first()

/** The rates: table rows on computers, cards on phones. */
export function rateRows(page: Page, phone: boolean): Locator {
  return phone
    ? page.getByRole('list', { name: 'FX rates' }).getByRole('listitem')
    : page.getByRole('table', { name: 'FX rates' }).locator('tbody tr')
}

/** The ⋯ of the rate "CBN GBP 28 Dec 2026". */
export const menuOf = (page: Page, target: string) =>
  page.getByRole('button', { name: `Actions for ${target}` })

/** Fills Add rate and adds it (the sheet must be open). */
export async function fillAdd(
  page: Page,
  r: {
    currency?: 'GBP' | 'USD' | 'EUR'
    source?: string
    rate: string
    date?: string
    note?: string
  },
) {
  const sheet = addSheet(page)
  if (r.currency) await sheet.getByRole('radio', { name: new RegExp(`^${r.currency}`) }).check()
  if (r.date) await sheet.getByLabel('Date').fill(r.date)
  if (r.source) await sheet.getByRole('radio', { name: r.source, exact: true }).check()
  await sheet.getByLabel(/^Rate \(₦ per 1/).fill(r.rate)
  if (r.note) await sheet.getByLabel('Note (optional)').fill(r.note)
  await sheet.getByRole('button', { name: 'Add rate', exact: true }).click()
}

/** Adds a rate from the header and waits for its toast. */
export async function addRate(page: Page, r: Parameters<typeof fillAdd>[1]) {
  await addButton(page).click()
  await fillAdd(page, r)
  await expect(addSheet(page)).toBeHidden()
}
