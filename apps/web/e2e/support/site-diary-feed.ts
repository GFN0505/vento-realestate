import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'
import { runFixture } from './fixtures'
import { PROJECT_NAMES, projectOf } from './projects'
import { signInAs } from './sign-in'
import type { SiteDiaryFixture } from './site-diary'
import { stubTiles } from './stub-tiles'

/*
 * Site diary feed, issues and Home e2e support (J-PRJ-02 reading, J-PRJ-06). Unlike
 * support/site-diary.ts (an empty diary, for writing), each test gets its own organization with
 * the golden thread's seeded diary, counted back from the run day: Victoria Gardens Phase 2 has
 * Halima's entries over two weeks (the last three with two photos each), a materials delay, a
 * resolved quality issue and an open safety issue (Block B, with a photo); Lekki Pearl has two
 * old entries and Parkview Residences yesterday's and two of today's. Kunle (project manager,
 * with Projects delete) and Halima (limited to Victoria Gardens Phase 2) sign in.
 */

export { expect, PROJECT_NAMES, projectOf }

export type DiaryRole = 'pm' | 'engineer' | 'author'

/** The site-diary fixture, with Tunde Bello: Projects edit but not delete, limited to Victoria. */
export type DiaryFixture = SiteDiaryFixture & {
  members: { author: { email: string; name: string; userId: string } }
}

export const SAFETY_ISSUE = 'Scaffold on Block B missing toe boards'
export const QUALITY_ISSUE = 'Honeycombing on column C4'

type Fixtures = {
  fixture: DiaryFixture
  /** A page signed in as that person, with the project's device settings (desktop or phone). */
  signIn: (role: DiaryRole) => Promise<Page>
}

export const test = base.extend<Fixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<DiaryFixture>('site-diary'))
  },
  signIn: async ({ browser, fixture, viewport }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    await use(async (role) => {
      // The project's device, with a width a test sets itself (`test.use({ viewport })`).
      const context = await browser.newContext({
        ...testInfo.project.use,
        ...(viewport && { viewport }),
      })
      contexts.push(context)
      const page = await context.newPage()
      await stubTiles(page)
      await signInAs(page, fixture.members[role], fixture.password)
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

/** Dark mode from the first paint (the theme is read from localStorage). */
export async function useDarkTheme(page: Page) {
  await page.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
}

/** A procedure called from the page, with its cookies: how a spec arranges or reads data. */
export async function rpc<T>(page: Page, path: string, input: unknown): Promise<T> {
  return page.evaluate(
    async ({ path, input }) => {
      const response = await fetch(`/rpc/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ json: input }),
      })
      return ((await response.json()) as { json: unknown }).json
    },
    { path, input },
  ) as Promise<T>
}

/** What an entry made from a spec may set; the rest is plain. */
type EntryOptions = {
  work?: string
  workers?: number
  entryOn?: string
  location?: { lat: number; lng: number; accuracyM: number; at: string } | null
  delay?: { reason: string; minutesLost: number; note?: string | null } | null
  issue?: { type: string; description: string } | null
}

/** Makes `count` entries (no photos) as the signed-in person; returns the last one's id. */
export async function addEntries(
  page: Page,
  projectId: string,
  count: number,
  options: EntryOptions = {},
): Promise<string> {
  const me = await rpc<{ user: { id: string } }>(page, 'account/me', {})
  return page.evaluate(
    async ({ projectId, count, userId, options }) => {
      const lagosDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(
        new Date(),
      )
      let id = ''
      for (let n = 0; n < count; n++) {
        const response = await fetch('/rpc/projects/diary/create', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            json: {
              clientId: crypto.randomUUID(),
              expectedUserId: userId,
              projectId,
              areaId: null,
              entryOn: options.entryOn ?? lagosDay,
              workDone: options.work ?? `Extra site entry number ${n + 1}`,
              phraseKeys: [],
              workers: options.workers ?? 10 + n,
              delay: options.delay ?? null,
              location: options.location ?? null,
              savedOnDeviceAt: new Date().toISOString(),
              queued: false,
              photos: [],
              issue: options.issue ?? null,
            },
          }),
        })
        if (!response.ok) throw new Error(`entry ${n + 1} was refused: ${response.status}`)
        const body = (await response.json()) as { json: { entry: { id: string } } }
        id = body.json.entry.id
      }
      return id
    },
    { projectId, count, userId: me.user.id, options },
  )
}

/** The feed's entries (articles), and the filter chip group. */
export const feedEntries = (page: Page) => page.getByRole('article')
export const feedChip = (page: Page, name: 'All' | 'Delays' | 'Issues' | 'Mine') =>
  page.getByRole('group', { name: 'Show' }).getByRole('button', { name, exact: true })

/** A project's Site diary or Issues tab. */
export async function openTab(page: Page, projectId: string, tab: 'diary' | 'issues', search = '') {
  await page.goto(`/projects/${projectId}?tab=${tab}${search}`)
  await expect(
    page.getByRole('tab', { name: tab === 'diary' ? 'Site diary' : 'Issues' }),
  ).toHaveAttribute('aria-selected', 'true')
}

/** The newest entry on a page of the feed whose text contains `text`, opened in its sheet. */
export async function openEntryWith(page: Page, text: string | RegExp) {
  await feedEntries(page).filter({ hasText: text }).first().getByRole('button').first().click()
}
