import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'
import { runFixture } from './fixtures'
import { toastOf } from './land'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Month locking's e2e support (Finance slice 6, J-FIN-08), on the `period-lock` fixture
 * (apps/api/src/test/e2e-period-lock.ts says what the books hold): three companies whose books
 * started 30 Sep 2026, so October and November can be locked; Victoria Gardens has four open
 * items in November and a waiting journal, Parkview is clean, Lekki Pearl has a late delivery in
 * October; Ikoyi Crest hasn't started. Aisha and Tunde (Finance), Olumide and Folake (owners;
 * `soleOwner: true` leaves Folake out), Kemi Ade (Accounting view only), Chioma Obi (Viewer).
 * Each test gets its own organization. Phones are 375 px wide.
 */

export { expect, toastOf }

type Person = { email: string; name: string; totpSecret?: string }
type Company = { id: string; name: string }
type Role = 'finance' | 'tunde' | 'owner' | 'secondOwner' | 'reader' | 'viewer'

export type PeriodLockFixture = {
  organizationId: string
  password: string
  members: Record<Role, Person>
  companies: Record<'victoria' | 'parkview' | 'lekki' | 'ikoyi', Company>
}

export const test = base.extend<{
  soleOwner: boolean
  fixture: PeriodLockFixture
  signIn: (role: Role) => Promise<Page>
}>({
  soleOwner: [false, { option: true }],
  fixture: async ({ soleOwner }, use) => {
    await use(runFixture<PeriodLockFixture>('period-lock', ...(soleOwner ? ['sole-owner'] : [])))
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

export const LOCKING = '/finance/accounting/month-locking'

export async function openLocking(page: Page, company: Company, query = '') {
  await page.goto(`${LOCKING}?entity=${company.id}${query}`)
  // A sheet from the address hides the page behind it from the accessibility tree.
  if (query.includes('sheet=')) return
  await expect(page.getByRole('heading', { level: 1, name: 'Month locking' })).toBeVisible()
}

export const monthHeading = (page: Page, name: string) =>
  page.getByRole('heading', { level: 2, name, exact: true })

/** The card's Lock (outside any sheet). */
export const lockButton = (page: Page, month: string) =>
  page.getByRole('main').getByRole('button', { name: `Lock ${month}`, exact: true })

export const reopenButton = (page: Page) =>
  page.getByRole('main').getByRole('button', { name: 'Reopen', exact: true })

export const lockSheet = (page: Page) => page.getByRole('dialog', { name: /^Lock .+\?$/ })
export const reopenSheet = (page: Page) => page.getByRole('dialog', { name: /^Reopen months for / })
export const sendSheet = (page: Page) => page.getByRole('dialog', { name: 'Send for approval' })
export const checklist = (page: Page) => page.getByRole('list', { name: 'Checklist' })

/** Locks the month on the card with nothing open, or with `reason` when something is. */
export async function lockMonth(page: Page, month: string, reason?: string) {
  await lockButton(page, month).click()
  const sheet = lockSheet(page)
  if (reason) await sheet.getByLabel(/^Reason to lock/).fill(reason)
  await sheet.getByRole('button', { name: `Lock ${month}`, exact: true }).click()
  await expect(sheet).toBeHidden()
}

/** The Lock many sheet over All companies ("Lock November 2026?"). */
export const lockManySheet = (page: Page) =>
  page.getByRole('dialog', { name: /^(Lock [A-Z]\w+ \d{4}\?|What happened)$/ })

/** The company cards on All companies. */
export const companyCards = (page: Page) => page.getByRole('list', { name: 'Companies' })

/** One company's card on All companies, found by its name link. */
export const companyCard = (page: Page, company: Company) =>
  companyCards(page)
    .getByRole('listitem')
    .filter({
      has: page.getByRole('link', { name: company.name, exact: true }),
    })

/** All companies, with every card in. */
export async function openAllCompanies(page: Page, query = '') {
  await page.goto(`${LOCKING}${query ? `?${query}` : ''}`)
  if (query.includes('sheet=')) return
  await expect(page.getByRole('heading', { level: 1, name: 'Month locking' })).toBeVisible()
  await expect(companyCards(page)).toBeVisible()
}

/**
 * The latest month that has ended in Lagos, as All companies' Lock names it: on 28 Dec 2026,
 * `{ through: '2026-11-30', month: 'November', label: 'November 2026' }`.
 */
export function latestEnded() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())
  const first = new Date(`${today.slice(0, 7)}-01T12:00:00Z`)
  const end = new Date(first.getTime() - 24 * 60 * 60 * 1000)
  const month = end.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })
  return {
    through: end.toISOString().slice(0, 10),
    month,
    label: `${month} ${end.getUTCFullYear()}`,
    /** "30 Nov 2026". */
    day: end.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }),
  }
}
