import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'
import type { BuyersFixture } from './buyers'
import { runFixture } from './fixtures'
import { toastOf } from './land'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Reserve and subscribe e2e support (Sales slice 3). Every test gets its own organization: the
 * buyers fixture plus the starter payment plans and the golden thread's sales, made by Grace
 * through the real services: Adaeze's offer on A-14 and Chidi's on Parkview B-02 (in GBP), Bola
 * Ade's 7% discount on Lekki Pearl C-11 waiting for the owner, and Ifeoma's hold on C-05.
 */

export { expect, toastOf }

export type SubscriptionsFixture = BuyersFixture

type Role = keyof SubscriptionsFixture['members']

export const test = base.extend<{
  fixture: SubscriptionsFixture
  signIn: (role: Role) => Promise<Page>
}>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<SubscriptionsFixture>('subscriptions'))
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

/** Opens a unit's sheet from the project's grid. */
export async function openUnitSheet(page: Page, projectId: string, unit: string) {
  await page.goto(`/sales/units?project=${projectId}`)
  await page.getByRole('button', { name: new RegExp(`^${unit},`) }).click()
  const sheet = page.getByRole('dialog', { name: `Unit ${unit}` })
  await expect(sheet).toBeVisible()
  return sheet
}

/** The New subscription sheet. */
export const flowOf = (page: Page) => page.getByRole('dialog', { name: 'New subscription' })
