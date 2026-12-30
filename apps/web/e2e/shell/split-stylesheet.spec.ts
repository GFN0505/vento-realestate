import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import type { BillsFixture } from '../support/bills'
import { runFixture } from '../support/fixtures'
import { signInAs } from '../support/sign-in'

/*
 * The two stylesheets (src/styles.css for Home, src/styles/full.css for the rest): nothing may show
 * a class that only full.css styles before full.css has applied, however late or flaky it is.
 * Build only (E2E_BUILD=1 or CI): development loads both at once.
 */

test.skip(!process.env.CI && !process.env.E2E_BUILD, 'needs the production build')
test.setTimeout(240_000)
test.use({ serviceWorkers: 'block', actionTimeout: 20_000 })

const FULL = '**/assets/full-*.css'
const assets = join(import.meta.dirname, '..', '..', 'dist', 'assets')

/** Class names only the full stylesheet styles. */
function fullOnlyClasses() {
  const names = (prefix: string) => {
    const file = readdirSync(assets).find((f) => f.startsWith(prefix) && f.endsWith('.css'))
    if (!file) throw new Error(`no ${prefix}*.css in dist`)
    const css = readFileSync(join(assets, file), 'utf8')
    const utilities = css.slice(css.indexOf('@layer utilities{'))
    const found = utilities.matchAll(/\.((?:\\[0-9a-fA-F]{1,6} ?|\\.|[a-zA-Z_-])(?:\\.|[\w-])*)/g)
    return new Set([...found].map((m) => (m[1] ?? '').replace(/\\(.)/g, '$1')))
  }
  const first = names('index-')
  return [...names('full-')].filter((name) => !first.has(name))
}

/** True once a full.css sheet can be read. A failed <link> still lists a sheet, which throws. */
function hasFull() {
  return [...document.styleSheets].some((sheet) => {
    try {
      return Boolean(sheet.href?.includes('/assets/full-')) && sheet.cssRules.length > 0
    } catch {
      return false
    }
  })
}

/** Records every visible element that needed full.css before it had applied. */
async function watchForUnstyled(page: Page) {
  await page.addInitScript(`window.__hasFull = ${hasFull.toString()}`)
  await page.addInitScript((classes: string[]) => {
    const only = new Set(classes)
    const seen: string[] = []
    Object.assign(window, { __unstyled: seen })
    const check = () => {
      if ((window as unknown as { __hasFull: () => boolean }).__hasFull()) return
      for (const el of document.querySelectorAll('[class]')) {
        const bad = [...el.classList].find((c) => only.has(c))
        if (bad && el.getClientRects().length > 0 && seen.length < 20)
          seen.push(`${location.pathname} <${el.tagName.toLowerCase()}> ${bad}`)
      }
    }
    new MutationObserver(check).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
    })
  }, fullOnlyClasses())
}

const unstyled = (page: Page) =>
  page.evaluate(() => (window as unknown as { __unstyled: string[] }).__unstyled)

const fullApplied = (page: Page) => page.evaluate(hasFull)

async function delayFull(page: Page, ms: number) {
  await page.route(FULL, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    await route.continue().catch(() => {})
  })
}

async function signedInOwner(page: Page) {
  const fixture = runFixture<BillsFixture>('bills')
  await signInAs(page, fixture.members.owner, fixture.password)
  return fixture
}

const h1 = (page: Page) => page.getByRole('heading', { level: 1 }).first()

test('Home needs nothing from the full stylesheet, light and dark', async ({ page }) => {
  await signedInOwner(page)
  await watchForUnstyled(page)
  await page.route(FULL, () => new Promise(() => {}))
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => localStorage.setItem('vento-theme', t), theme)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(h1(page)).toBeVisible()
    // Home's panels have loaded once nothing says it is busy.
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
    expect(await unstyled(page)).toEqual([])
  }
})

test('every deep link waits for a late stylesheet before it paints', async ({ page }) => {
  const fixture = await signedInOwner(page)
  await watchForUnstyled(page)
  await delayFull(page, 2000)
  const links = [
    '/land',
    '/projects',
    '/sales/units',
    '/sales/buyers',
    '/sales/applications',
    '/sales/subscriptions',
    '/sales/overdue',
    '/finance',
    '/finance/bills',
    `/finance/bills/${fixture.bills.approved.id}`,
    '/finance/receipts',
    '/finance/taxes',
    '/finance/accounting',
    '/finance/bank-accounts',
    '/finance/buyers-who-owe',
    '/purchase-orders',
    '/vendors',
    '/contacts',
    '/approvals',
    '/diary',
    '/estates',
    '/settings/integrations',
    '/settings/team',
    '/settings/organization',
    '/no-such-page',
  ]
  const problems: string[] = []
  for (const link of links) {
    await page.goto(link)
    await expect(h1(page), link).toBeVisible()
    problems.push(...(await unstyled(page)))
  }
  expect(problems).toEqual([])
})

test('signed-out pages wait for a late stylesheet', async ({ page }) => {
  await watchForUnstyled(page)
  await delayFull(page, 2000)
  for (const link of ['/sign-in', '/sign-up', '/forgot-password', '/status']) {
    await page.goto(link)
    await expect(h1(page), link).toBeVisible()
    expect(await unstyled(page)).toEqual([])
  }
})

test('clicking from Home while the stylesheet is late never shows unstyled screens', async ({
  page,
}, info) => {
  await signedInOwner(page)
  await watchForUnstyled(page)
  await delayFull(page, 3000)
  await page.reload()
  await expect(h1(page)).toBeVisible()
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  const phone = info.project.name === 'mobile'
  if (phone) {
    await page.getByRole('button', { name: 'More', exact: true }).click()
    // Let the sheet finish sliding in before choosing from it.
    await page
      .getByRole('dialog')
      .evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
  }
  await page.getByRole('link', { name: /^Land/ }).first().click()
  await expect(page).toHaveURL(/\/land/)
  await expect(h1(page)).toBeVisible()
  expect(await unstyled(page)).toEqual([])
})

test('a stylesheet download that fails once on Home is tried again for the next screen', async ({
  page,
}, info) => {
  await signedInOwner(page)
  let dropped = true
  await page.route(FULL, (route) => (dropped ? route.abort() : route.continue()))
  // Home's idle download of ⌘K brings the stylesheet: let that fail, then the signal returns.
  const failed = page.waitForEvent(
    'requestfailed',
    (r) => r.resourceType() === 'stylesheet' && r.url().includes('/assets/full-'),
  )
  await page.reload()
  await expect(h1(page)).toBeVisible()
  await failed
  dropped = false
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.screenshot({ path: info.outputPath('palette-after-drop.png') })
  await expect.poll(() => fullApplied(page), { timeout: 8000 }).toBe(true)
})
