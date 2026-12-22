import type { Locator, Page } from '@playwright/test'
import { api, expect, GARDENS, gardensOf, test as salesTest } from './sales'

/*
 * Support for Sales' click-through specs: the phone is 375 px wide (the Pixel 7 profile is 412),
 * a theme switch, and helpers that seed a project's units and price lists through the API as the
 * person on the page, so each spec starts at the screen under test.
 */

export { visible } from './sales'
export { api, expect, GARDENS, gardensOf }

export const PHONE_WIDTH = 375

export const test = salesTest.extend({
  signIn: async ({ signIn }, use, testInfo) => {
    await use(async (role) => {
      const page = await signIn(role)
      if (testInfo.project.name === 'mobile')
        await page.setViewportSize({ width: PHONE_WIDTH, height: 812 })
      return page
    })
  },
})

export const isPhone = (testInfo: { project: { name: string } }) =>
  testInfo.project.name === 'mobile'

/** Dark mode for every page load after this (the theme is read from storage at start). */
export async function useDark(page: Page) {
  await page.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
}

export async function expectTheme(page: Page, theme: 'light' | 'dark') {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.classList.contains('dark')))
    .toBe(theme === 'dark')
}

/** The page never scrolls sideways (375 px rule). */
export async function expectNoSidewaysScroll(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(over, 'the page scrolls sideways').toBeLessThanOrEqual(0)
}

/** A day in Lagos, `offset` days from today, as YYYY-MM-DD. */
export async function lagosDay(page: Page, offset = 0): Promise<string> {
  return page.evaluate((days) => {
    const now = new Date()
    now.setUTCDate(now.getUTCDate() + days)
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(now)
  }, offset)
}

export type SeedType = { id: string; name: string }

/** A unit type and a run of units in E2E Gardens (or another project), as Grace. */
export async function seedUnits(
  page: Page,
  projectId: string,
  run: { block: string; from: string; to?: string },
  type: { name: string; kind?: string; bedrooms?: number; sizeSqm?: string } = { name: 'Plot' },
): Promise<SeedType> {
  const made = await api<SeedType>(page, 'sales/unitTypes/create', {
    projectId,
    kind: 'plot',
    sizeSqm: '600',
    ...type,
  })
  await api(page, 'sales/units/bulkCreate', {
    projectId,
    rows: [{ blockName: run.block, from: run.from, to: run.to, typeId: made.id }],
  })
  return made
}

type ListInput = {
  name: string
  effectiveFrom: string
  prices: { typeId: string; price: string }[]
  note?: string
}

export type SeededList = { id: string; version: number; name: string }

/** A price list as a draft, as Grace. */
export async function seedDraft(page: Page, projectId: string, input: ListInput) {
  return api<SeededList>(page, 'sales/priceLists/create', {
    projectId,
    unitPrices: [],
    charges: [],
    ...input,
  })
}

/** Sends a draft for approval with a reason. */
export async function sendList(
  page: Page,
  list: SeededList,
  reason = 'Prices for the next release.',
) {
  return api<{ list: SeededList; notice: string }>(page, 'sales/priceLists/send', {
    id: list.id,
    expectedVersion: list.version,
    reason,
  })
}

/** Aisha opens a waiting request in the inbox and decides it. */
export async function decideInInbox(
  page: Page,
  title: string,
  decision: 'approve' | 'reject',
  comment = '',
) {
  await page.goto('/approvals')
  await expect(page.getByRole('heading', { name: 'Approvals', level: 1 })).toBeVisible()
  await page.getByRole('link', { name: new RegExp(`^${title}`) }).click()
  await expect(
    page.getByRole('heading', { name: title, level: 2 }).locator('visible=true'),
  ).toBeVisible()
  if (comment)
    await page
      .getByLabel(/^Comment/)
      .locator('visible=true')
      .fill(comment)
  if (decision === 'reject') {
    await page.getByRole('button', { name: 'Reject', exact: true }).locator('visible=true').click()
  } else {
    await page
      .getByRole('button', { name: /^Approve / })
      .locator('visible=true')
      .first()
      .click()
  }
  // Decided: the request has left the waiting list.
  await expect(page.getByRole('link', { name: new RegExp(`^${title}`) })).toHaveCount(0)
}

export const dialogOf = (page: Page, name: string | RegExp): Locator =>
  page.getByRole('dialog', { name })

/** A call to the API that may be refused: the outcome, never a throw. */
export async function tryApi(
  page: Page,
  path: string,
  input: unknown,
): Promise<{ ok: boolean; status: number; code?: string; message?: string }> {
  return page.evaluate(
    async ({ path, input }) => {
      const response = await fetch(`/rpc/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ json: input }),
      })
      const body = (await response.json()) as { json?: { code?: string; message?: string } }
      return {
        ok: response.ok,
        status: response.status,
        code: body.json?.code,
        message: body.json?.message,
      }
    },
    { path, input },
  )
}

/** Answers a call with a server error until `release()`: the error state, then Try again. */
export async function failCall(page: Page, path: string) {
  let failing = true
  await page.route(`**/rpc/${path}`, (route) =>
    failing
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"json":{"code":"INTERNAL_SERVER_ERROR","status":500,"message":"Server error"}}',
        })
      : route.continue(),
  )
  return {
    release: async () => {
      failing = false
    },
  }
}

/** Holds a call until `release()`: the loading state. */
export async function holdCall(page: Page, path: string) {
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(`**/rpc/${path}`, async (route) => {
    await gate
    await route.continue()
  })
  return { release: () => release() }
}
