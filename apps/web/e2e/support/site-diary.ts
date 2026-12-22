import { test as base, expect, type Page } from '@playwright/test'
import { runFixture } from './fixtures'
import type { ProjectsFixture } from './projects'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Site diary e2e support (J-PRJ-02). Every test gets its own organization (`site-diary empty`):
 * the projects fixture plus Halima Yusuf, a project manager limited to Victoria Gardens Phase 2,
 * with no diary entries. Her outbox lives in the browser context's IndexedDB, which is new per
 * test, so tests never see each other's queue.
 */

export type SiteDiaryFixture = Omit<ProjectsFixture, 'members'> & {
  members: ProjectsFixture['members'] & {
    engineer: { email: string; name: string; userId: string; totpSecret: string }
  }
}

/** The service worker (and so offline start) exists only in a production build. */
export const HAS_BUILD = Boolean(process.env.CI || process.env.E2E_BUILD)
export const NEEDS_BUILD =
  'The service worker registers only in a production build: run with E2E_BUILD=1 after building the web app'

type Fixtures = {
  fixture: SiteDiaryFixture
  /** Halima, signed in on a fresh browser context (desktop or phone, as the project sets). */
  halima: Page
}

export const test = base.extend<Fixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<SiteDiaryFixture>('site-diary', 'empty'))
  },
  halima: async ({ context, fixture }, use) => {
    const page = await context.newPage()
    await stubTiles(page)
    await signInAs(page, fixture.members.engineer, fixture.password)
    await use(page)
  },
})

export { expect }

/** The diary entries the server holds for this person's organization, newest first. */
export async function serverEntries(page: Page) {
  const result = await page.evaluate(async () => {
    const response = await fetch('/rpc/projects/diary/list', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ json: { pageSize: 30 } }),
    })
    return (await response.json()) as { json: { items: ServerEntry[]; total: number } }
  })
  return result.json
}

export type ServerEntry = {
  id: string
  workDone: string
  workers: number
  entryOn: string
  queued: boolean
  photoCount: number
  delay: { reason: string; minutesLost: number; note: string | null } | null
  issue: { type: string; status: string } | null
  area: { name: string } | null
}

/** Opens the entry form online and waits until the service worker controls the page. */
export async function openFormOnline(page: Page) {
  await page.goto('/diary/new')
  await expect(page.getByRole('heading', { name: 'New diary entry' })).toBeVisible()
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  // The first install claims the page; a reload proves the worker answers and the form still opens.
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true)
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const names = await caches.keys()
        return names.some((n) => n.startsWith('vento-precache-'))
      }),
    )
    .toBe(true)
  // The offline start is kept once the session's expiry is known (a moment after the form opens).
  await expect.poll(() => page.evaluate(hasOfflineStart)).toBe(true)
}

/** The phone holds the last session's snapshot, and the key naming whose it is. */
export function hasOfflineStart(): Promise<boolean> {
  return new Promise((resolve) => {
    const open = indexedDB.open('vento-site')
    // Not created yet: never create it here (an empty version 1 would stop the app's upgrade).
    open.onupgradeneeded = () => open.transaction?.abort()
    open.onerror = () => resolve(false)
    open.onsuccess = () => {
      const db = open.result
      if (!db.objectStoreNames.contains('session')) {
        db.close()
        resolve(false)
        return
      }
      const read = db.transaction('session').objectStore('session').get('last')
      read.onsuccess = () => {
        db.close()
        resolve(read.result !== undefined && localStorage.getItem('vento-site:user') !== null)
      }
      read.onerror = () => resolve(false)
    }
  })
}

/** Fills the form's text parts; the rest are left as pre-filled. */
export async function fillEntry(
  page: Page,
  input: { work: string; workers?: number; area?: string },
) {
  if (input.area) await page.getByRole('button', { name: input.area, exact: true }).click()
  await page.getByLabel('Work done').fill(input.work)
  if (input.workers !== undefined)
    await page.getByLabel('Workers on site').fill(String(input.workers))
}

export const saveButton = (page: Page) => page.getByRole('button', { name: /^Save entry/ })

/** The top bar's chip: "2 queued", named "2 entries waiting to sync". */
export const queueChip = (page: Page, count: number) =>
  page.getByRole('button', {
    name: count === 1 ? '1 entry waiting to sync' : `${count} entries waiting to sync`,
  })

/** The chip once the entry may already be refused: "1 not sent", named "1 entry not sent. Review". */
export const queueChipAnyState = (page: Page, count: number) => {
  const which = count === 1 ? '1 entry' : `${count} entries`
  return page.getByRole('button', {
    name: new RegExp(`^${which} (waiting to sync|not sent\\. Review)$`),
  })
}

/** Polls the server until it holds `total` entries (the outbox sends in the background). */
export async function expectServerTotal(page: Page, total: number) {
  await expect.poll(async () => (await serverEntries(page)).total, { timeout: 60_000 }).toBe(total)
}

/** The device's own database for the outbox, emptied: how a spec resets (decision 0031). */
export async function clearOutbox(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.deleteDatabase('vento-site')
        request.onsuccess = request.onerror = request.onblocked = () => resolve()
      }),
  )
}
