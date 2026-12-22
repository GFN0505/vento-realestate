import AxeBuilder from '@axe-core/playwright'
import { expect, type Locator, type Page } from '@playwright/test'
import { settle } from './projects'

/* Helpers for allocation's click-through (allocation-click.spec.ts). */

export const phone = (testInfo: { project: { name: string } }) => testInfo.project.name === 'mobile'

async function axe(page: Page) {
  await settle(page)
  const { violations } = await new AxeBuilder({ page }).analyze()
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
  ).toEqual([])
}

/** Axe in the theme the page is in, then the other one (contrast differs), then back. */
export async function expectAccessible(page: Page) {
  await axe(page)
  const flip = () =>
    page.evaluate(() => {
      const root = document.documentElement
      const dark = root.classList.toggle('dark')
      root.style.colorScheme = dark ? 'dark' : 'light'
    })
  await flip()
  await axe(page)
  await flip()
}

export async function expectNoSidewaysScroll(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(over, 'the page scrolls sideways').toBeLessThanOrEqual(0)
}

/** Answers allocate with a server error until `release()`. */
export async function failAllocate(page: Page) {
  let failing = true
  await page.route('**/rpc/sales/subscriptions/allocate', (route) =>
    failing
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"json":{"code":"INTERNAL_SERVER_ERROR","status":500,"message":"Server error"}}',
        })
      : route.continue(),
  )
  return () => {
    failing = false
  }
}

type Detail = {
  allocation: Record<string, unknown>
  allocationLetters: { version: number }[]
  can: Record<string, unknown>
}

/**
 * Rewrites the subscription the page reads: for states the fixture has no sale in (a letter at
 * its 20th version, an allocation recorded from the sales register).
 */
export async function patchDetail(page: Page, patch: (d: Detail) => void) {
  await page.route('**/rpc/sales/subscriptions/get', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { json: Detail }
    patch(body.json)
    await route.fulfill({ response, json: body })
  })
}

/** Presses Tab until `target` has focus, as a keyboard user would reach it. */
export async function tabTo(page: Page, target: Locator, most = 80) {
  for (let i = 0; i < most; i++) {
    await page.keyboard.press('Tab')
    if (await target.evaluate((el) => el === document.activeElement)) return
  }
  throw new Error(`Tab never reached the target in ${most} presses`)
}
