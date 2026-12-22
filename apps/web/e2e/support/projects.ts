import {
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test'
import { runFixture } from './fixtures'
import { type LandFixture, SURVEY_PDF, toastOf } from './land'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Projects e2e support. Every test gets its own organization (the `projects` fixture: the land
 * fixture's companies, parcels and people, plus Kunle Ojo as project manager and the four
 * golden-thread projects), so tests never depend on each other or on order. Dates in the seed are
 * relative to the run day: Victoria Gardens Phase 2 is at 46% with its roof slab 12 days late.
 */

type Person = { email: string; name: string; totpSecret?: string }

export type ProjectsFixture = Omit<LandFixture, 'members'> & {
  members: LandFixture['members'] & { pm: Person }
  /** Keyed by name: the four golden-thread projects. */
  projects: Record<string, string>
}

export const PROJECT_NAMES = {
  victoria: 'Victoria Gardens Phase 2',
  parkview: 'Parkview Residences',
  lekki: 'Lekki Pearl',
  abuja: 'Abuja Heights',
} as const

export const createProjectsFixture = () => runFixture<ProjectsFixture>('projects')

export function projectOf(
  fixture: ProjectsFixture,
  name: (typeof PROJECT_NAMES)[keyof typeof PROJECT_NAMES],
) {
  const id = fixture.projects[name]
  if (!id) throw new Error(`The projects fixture has no "${name}"`)
  return id
}

type Role = keyof ProjectsFixture['members']

type ProjectsFixtures = {
  fixture: ProjectsFixture
  /** A page signed in as that person, with the project's device settings (desktop or phone). */
  signIn: (role: Role) => Promise<Page>
  /** A second, independent browser session of the same signed-in person (another device). */
  secondSession: (page: Page) => Promise<Page>
}

export const test = base.extend<ProjectsFixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(createProjectsFixture())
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

/** Opens a project's page and waits for its heading. */
export async function openProject(page: Page, id: string, name: string, search = '') {
  await page.goto(`/projects/${id}${search}`)
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
}

/** The Update progress sheet; the phone has the sticky bar instead of the header button. */
export async function openProgressSheet(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Update progress' }).locator('visible=true').click()
  const sheet = page.getByRole('dialog', { name: 'Update progress' })
  await expect(sheet).toBeVisible()
  return sheet
}

/** The project filter in the top bar (a native select labelled "Project"). */
export const projectFilter = (page: Page) =>
  page.getByRole('combobox', { name: 'Project', exact: true }).locator('visible=true')

export { expect, SURVEY_PDF, toastOf }

/** Waits for two frames in a row with no animation running, so colours aren't read mid-fade. */
export async function settle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let still = 0
        const tick = () => {
          const running = document.getAnimations().some((a) => a.playState === 'running')
          still = running ? 0 : still + 1
          if (still >= 2) resolve()
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
  )
}
