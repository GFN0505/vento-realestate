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
 * Revaluation's e2e support (Finance slice 7 PR 4, J-FIN-08 step 2), on the `fx-revaluation`
 * fixture (apps/api/src/test/e2e-fx-revaluation.ts says what the books hold): Parkview
 * Residences SPV Ltd's books from 30 Sep 2026, Access ··7890 holding £25,200.00 at ₦1,960/£,
 * Temitope Ogunleye's cancelled sale owing £11,340.00 back, and one CBN GBP rate, ₦1,975.00 on Fri 30
 * Oct 2026. Aisha Bello (Finance), Olumide Bankole (owner), Kemi Ade (Accounting view only). Each
 * test gets its own organization. Phones are 375 px wide.
 */

export { expect, toastOf }

type Person = { email: string; name: string; totpSecret?: string }
type Company = { id: string; name: string }
type Role = 'finance' | 'owner' | 'reader' | 'oneCompany'

export type RevaluationFixture = {
  organizationId: string
  password: string
  members: Record<Role, Person>
  companies: { parkview: Company }
}

export const test = base.extend<{
  fixture: RevaluationFixture
  signIn: (role: Role) => Promise<Page>
}>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<RevaluationFixture>('fx-revaluation'))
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

export const REVALUATION = '/finance/accounting/revaluation'

/** The world's figures at 31 Oct 2026 (CBN ₦1,975.00 of Fri 30 Oct). */
export const OCTOBER = {
  bank: {
    account: '1150-01 Access Bank ··7890',
    balance: '£25,200.00',
    carrying: '₦49,392,000.00',
    new: '₦49,770,000.00',
    difference: '+₦378,000.00 gain',
  },
  refund: {
    account: /SUB-\d{4} · Refunds payable/,
    balance: '£11,340.00',
    carrying: '₦22,226,400.00',
    new: '₦22,396,500.00',
    difference: '−₦170,100.00 loss',
  },
  total: 'Gain ₦207,900.00 to 7110 FX gains and losses: unrealised',
  post: 'Post ₦207,900.00 revaluation',
  label: 'CBN · Fri 30 Oct 2026',
} as const

export async function openRevaluation(page: Page, company: Company, query = '') {
  await page.goto(`${REVALUATION}?entity=${company.id}${query}`)
  // A sheet from the address hides the page behind it from the accessibility tree.
  if (query.includes('sheet=')) return
  await expect(page.getByRole('heading', { level: 1, name: 'Revaluation' })).toBeVisible()
}

/** The page's Post revaluation (outside any sheet). */
export const postButton = (page: Page) =>
  page.getByRole('main').getByRole('button', { name: 'Post revaluation', exact: true })

export const postSheet = (page: Page) =>
  page.getByRole('dialog', { name: /^Post the revaluation at / })

export const runSheet = (page: Page) => page.getByRole('dialog', { name: /^Revaluation JE-/ })

/** One balance: a table row on computers, a card on phones, found by its account. */
export function balance(page: Page, phone: boolean, account: string | RegExp): Locator {
  const rows = phone
    ? page.getByRole('list', { name: 'Foreign balances' }).getByRole('listitem')
    : page.getByRole('table', { name: 'Foreign balances' }).locator('tbody tr')
  return rows.filter({ hasText: account })
}

/** A balance shows each of its figures. */
export async function expectFigures(row: Locator, figures: Record<string, string | RegExp>) {
  for (const value of Object.values(figures)) await expect(row).toContainText(value)
}
