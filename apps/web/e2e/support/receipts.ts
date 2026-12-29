import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'
import type { BuyersFixture } from './buyers'
import { runFixture } from './fixtures'
import { toastOf } from './land'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Receipts e2e support (payments slice 2). Every test gets its own organization: the
 * subscriptions fixture plus the companies' bank accounts, Tunde Bakare's sale behind and
 * Kelechi's ₦6m in cash held for AML review, all recorded by Aisha (Finance). Adaeze's A-14 and
 * Chidi's B-02 (in pounds) stay offered, so the specs record their deposits.
 */

export { expect, toastOf }

export type ReceiptsFixture = BuyersFixture

type Role = keyof ReceiptsFixture['members']

export const test = base.extend<{
  /** Adds the golden thread's CBN GBP rate (Chidi's sale rate, dated today), as `pnpm db:seed` does. */
  fx: boolean
  fixture: ReceiptsFixture
  signIn: (role: Role) => Promise<Page>
}>({
  fx: [false, { option: true }],
  fixture: async ({ fx }, use) => {
    await use(runFixture<ReceiptsFixture>('receipts', ...(fx ? ['fx'] : [])))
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

/** The Record receipt sheet. */
export const recordSheetOf = (page: Page) => page.getByRole('dialog', { name: 'Record receipt' })

/** Opens a subscription from the Subscriptions list by its buyer. */
export async function openSubscription(page: Page, buyer: string) {
  await page.goto('/sales/subscriptions')
  await page
    .getByRole('link', { name: new RegExp(buyer) })
    .first()
    .click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('SUB-')
}
