import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'
import type { BuyersFixture } from './buyers'
import { runFixture } from './fixtures'
import { toastOf } from './land'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Allocation e2e support (Sales slice 6). Every test gets its own organization: the
 * subscriptions fixture with every seeded receipt and the golden thread's allocations, through
 * the real services. Adaeze's A-14 is ready at 52%; Chidi's B-02 is allocated with AL-0001;
 * Kelechi Nwosu has ₦6m held for AML review; Tunde Bakare is overdue; Kunle Balogun is Facility
 * (no Compliance view). Phones are 375 px wide.
 */

export { expect, toastOf }

export type AllocationsFixture = Omit<BuyersFixture, 'members'> & {
  members: BuyersFixture['members'] & {
    /** Only with the `facility` option. */
    facility?: { email: string; name: string; totpSecret: string }
  }
}

type Role = keyof AllocationsFixture['members']

export const PHONE_WIDTH = 375

export const test = base.extend<{
  /**
   * `blocked`: an active caveat on Victoria Gardens Phase 2's land; `facility`: adds Kunle
   * Balogun (Facility). Set with `test.use`.
   */
  fixtureOption: string | undefined
  fixture: AllocationsFixture
  signIn: (role: Role) => Promise<Page>
}>({
  fixtureOption: [undefined, { option: true }],
  fixture: async ({ fixtureOption }, use) => {
    const args = fixtureOption ? ['allocations', fixtureOption] : ['allocations']
    await use(runFixture<AllocationsFixture>(...args))
  },
  signIn: async ({ browser, fixture }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    await use(async (role) => {
      const context = await browser.newContext({ ...testInfo.project.use })
      contexts.push(context)
      const page = await context.newPage()
      if (testInfo.project.name === 'mobile') {
        await page.setViewportSize({ width: PHONE_WIDTH, height: 812 })
      }
      await stubTiles(page)
      const member = fixture.members[role]
      if (!member) throw new Error(`Sign in as ${role}: use test.use({ fixtureOption: '${role}' })`)
      await signInAs(page, member, fixture.password)
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

/** Opens a subscription from the Subscriptions list by its buyer. */
export async function openSale(page: Page, buyer: string) {
  await page.goto('/sales/subscriptions')
  await page
    .getByRole('link', { name: new RegExp(buyer) })
    .first()
    .click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('SUB-')
}

export const documentsOf = (page: Page) => page.getByRole('region', { name: 'Documents' })

export const confirmOf = (page: Page, name: string | RegExp) =>
  page.getByRole('alertdialog', { name })

/** The header's Issue allocation letter (the Documents card has its own while ready). */
export const issueOf = (page: Page) =>
  page.locator('main header').getByRole('button', { name: 'Issue allocation letter' })
