import type { Locator, Page } from '@playwright/test'
import { BUYERS, type BuyersFixture, test as buyersTest, expect } from './buyers'
import { runFixture } from './fixtures'
import { api } from './sales'
import { sql } from './sql'

/*
 * Click-through support for Buyers, Contacts and KYC (Sales slice 2 PR 2). The desktop project
 * runs at 1280 px and the mobile project is set to exactly 375 px (the Pixel 7 profile is 412;
 * J-SAL-09 and J-CMP-01 cover that). Dark mode is read from storage at page start.
 */

export type { BuyersFixture }
export { api, BUYERS, expect }

export const PHONE_WIDTH = 375
export const DESKTOP_WIDTH = 1280

type Role = keyof BuyersFixture['members']
type Theme = 'light' | 'dark'

export const isPhone = (testInfo: { project: { name: string } }) =>
  testInfo.project.name === 'mobile'

export const test = buyersTest.extend<{
  /** signIn at the project's exact width, in the given theme. */
  signInAt: (role: Role, theme?: Theme, options?: { raw?: boolean }) => Promise<Page>
}>({
  signInAt: async ({ signIn }, use, testInfo) => {
    await use(async (role, theme = 'light', options = {}) => {
      const page = await signIn(role)
      await page.addInitScript((t) => localStorage.setItem('vento-theme', t), theme)
      if (isPhone(testInfo) && !options.raw) await holdProfileInsidePhone(page)
      await page.setViewportSize(
        isPhone(testInfo)
          ? { width: PHONE_WIDTH, height: 812 }
          : { width: DESKTOP_WIDTH, height: 800 },
      )
      await page.reload()
      return page
    })
  },
})

/**
 * KNOWN APP BUG (reported, see the profile fit test): at 375 px a buyer's profile is 386 px wide,
 * so the mobile browser zooms the page out and Playwright's clicks land beside their targets.
 * Every other phone test would hang on it, so they hold the profile's grid to the screen; the
 * fit test signs in with `raw: true` and sees the page as it ships.
 */
async function holdProfileInsidePhone(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style')
      style.textContent =
        '@media (max-width: 1023px) { main .grid.items-start { grid-template-columns: minmax(0, 1fr) } }'
      document.head.append(style)
    })
  })
}

export async function expectTheme(page: Page, theme: Theme) {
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

/** A control a thumb can hit: at least 44 px tall on phones. */
export async function expectTapTarget(locator: Locator) {
  const box = await locator.boundingBox()
  expect(box?.height ?? 0, `tap target height of ${locator}`).toBeGreaterThanOrEqual(43.5)
}

/** The contact id of a buyer by name, read from the list's own link. */
export async function contactIdOf(page: Page, name: string): Promise<string> {
  const href = await page
    .getByRole('link', { name: new RegExp(`^${name}`) })
    .first()
    .getAttribute('href')
  const id = href?.match(/\/contacts\/([0-9a-f-]{36})/)?.[1]
  if (!id) throw new Error(`No contact link for ${name}: ${href}`)
  return id
}

/** Runs a service-level state the UI can't reach: the e2e database, triggers off. */
export const setRoleOf = (email: string, role: string) => runFixture('set-role', email, role)

/** A fresh buyer through the API as the person on the page; returns the contact id. */
export async function addBuyer(
  page: Page,
  input: {
    name: string
    phone: string
    country?: string
    kind?: 'individual' | 'company'
    rcNumber?: string
  },
): Promise<string> {
  const made = await api<{ id: string }>(page, 'sales/buyers/create', {
    kind: 'individual',
    country: 'NG',
    ...input,
  })
  return made.id
}

/** Moves every buyer in the organization's KYC with an ID to a date that has passed. */
export function expireId(contactId: string, date = '2024-01-31') {
  sql('update buyer_kyc set id_expires_on = $2 where contact_id = $1', [contactId, date])
}

/**
 * Takes Compliance edit away from every role but Sales in this organization, so nobody else
 * could verify (the "No one else could verify" fallback).
 */
export function leaveOnlySalesToVerify(organizationId: string) {
  sql(
    `delete from role_permissions rp using roles r
       where rp.role_id = r.id and rp.organization_id = $1 and rp.module = 'compliance'
         and rp.action = 'edit' and r.key <> 'sales'`,
    [organizationId],
  )
}

/** A role without Projects view: vendor matches are then someone the viewer can't open. */
export function takeProjectsFrom(organizationId: string, roleKey: string) {
  sql(
    `delete from role_permissions rp using roles r
       where rp.role_id = r.id and rp.organization_id = $1 and rp.module = 'projects' and r.key = $2`,
    [organizationId, roleKey],
  )
}

/** The sheet's right edge sits inside the screen once it has finished sliding in. */
export async function expectInsideScreen(page: Page, target: Locator) {
  const width = page.viewportSize()?.width ?? 0
  await expect
    .poll(async () => {
      const box = await target.boundingBox()
      return box ? Math.round(box.x + box.width) : Number.POSITIVE_INFINITY
    })
    .toBeLessThanOrEqual(width)
}

/** Nothing inside the element is wider than the element (no sideways scroll within a sheet). */
export async function expectNoInnerOverflow(target: Locator) {
  const over = await target.evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(over, 'the sheet scrolls sideways').toBeLessThanOrEqual(0)
}
