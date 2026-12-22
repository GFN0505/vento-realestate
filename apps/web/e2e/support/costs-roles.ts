import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'
import { runFixture } from './fixtures'
import type { ProjectsFixture } from './projects'
import { signInAs } from './sign-in'
import type { SiteDiaryFixture } from './site-diary'
import { stubTiles } from './stub-tiles'

/*
 * Costs e2e support for access-state specs: the site-diary fixture (the projects fixture plus
 * Halima Yusuf, a project manager limited to Victoria Gardens Phase 2, with `engineer` as her
 * key) with a `signIn` that takes any member, so a spec can try one control as an owner, the
 * project manager, Halima, a viewer, or someone without Projects (the HR role).
 */

type Role = keyof SiteDiaryFixture['members']

export type CostsFixture = SiteDiaryFixture & Pick<ProjectsFixture, 'projects'>

export const test = base.extend<{
  fixture: CostsFixture
  signIn: (role: Role) => Promise<Page>
  secondSession: (page: Page) => Promise<Page>
}>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<CostsFixture>('site-diary', 'empty'))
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
  secondSession: async ({ browser }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    await use(async (page) => {
      const state = await page.context().storageState()
      const context = await browser.newContext({ ...testInfo.project.use, storageState: state })
      contexts.push(context)
      const second = await context.newPage()
      await stubTiles(second)
      return second
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

export { expect }
