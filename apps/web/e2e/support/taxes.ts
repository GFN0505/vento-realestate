import { readFile } from 'node:fs/promises'
import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'
import { type BillsFixture, checked, dayText, isPhone, plusDays, toastOf } from './bills'
import { runFixture } from './fixtures'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Taxes' e2e support (Finance slice 10), on the `taxes` fixture (apps/api/src/test/e2e-taxes.ts):
 * WHT paid this month (NRS ₦892,000.00, Ogun ₦40,000.00) and last month (23 payments to the NRS).
 */

export { checked, dayText, expect, isPhone, plusDays, toastOf }

type Ref = { id: string; number: string }

export type TaxesFixture = BillsFixture & {
  taxes: {
    thisMonth: string
    lastMonth: string
    paidLast: string
    wemaId: string
    emails: { bua: string; roofing: string }
    bills: Record<'bua' | 'roofing' | 'ade' | 'piling' | 'oldBua', Ref>
  }
}

type Role = keyof BillsFixture['members']

export const test = base.extend<{
  fixture: TaxesFixture
  signIn: (role: Role) => Promise<Page>
}>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<TaxesFixture>('taxes'))
  },
  signIn: async ({ browser, fixture }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    await use(async (role) => {
      const context = await browser.newContext({ ...testInfo.project.use, acceptDownloads: true })
      contexts.push(context)
      const page = await context.newPage()
      if (testInfo.project.name === 'mobile')
        await page.setViewportSize({ width: 375, height: 812 })
      await stubTiles(page)
      await signInAs(page, fixture.members[role], fixture.password)
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

const LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** "2026-12" → "December 2026". */
export const monthName = (month: string) =>
  `${LONG[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`

/**
 * Day `day` of the month after `month`, or that month's last day when it is shorter (as the app
 * does: day 30 after January is 28 Feb, not 2 Mar). Day 0 is `month`'s own last day.
 */
export function dueIn(month: string, day: number): string {
  const [y = 0, m = 0] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(day, last), 12)).toISOString().slice(0, 10)
}

export async function openTaxes(page: Page, query = '') {
  await page.goto(`/finance/taxes${query}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Taxes' })).toBeVisible()
}

export const nrs = (page: Page) => page.getByRole('region', { name: 'WHT to NRS', exact: true })
export const ogun = (page: Page) =>
  page.getByRole('region', { name: 'WHT to Ogun State IRS', exact: true })

export const remitSheet = (page: Page) => page.getByRole('dialog', { name: /^Remit WHT to / })
export const recordIn = (page: Page) => remitSheet(page).getByRole('button', { name: /^Record/ })

export async function openRemit(page: Page, card: ReturnType<typeof nrs>) {
  await card.getByRole('button', { name: 'Record remittance' }).click()
  const sheet = remitSheet(page)
  await expect(sheet.getByLabel('From account')).toBeVisible()
  return sheet
}

export async function fromWema(page: Page) {
  const select = remitSheet(page).getByLabel('From account')
  const value = await select.locator('option', { hasText: '6789' }).getAttribute('value')
  await select.selectOption(value ?? '')
}

export async function remit(page: Page, card: ReturnType<typeof nrs>, reference: string) {
  const sheet = await openRemit(page, card)
  await fromWema(page)
  await sheet.getByLabel(/receipt reference/).fill(reference)
  await recordIn(page).click()
  await expect(sheet).toBeHidden()
}

export const remittances = (card: ReturnType<typeof nrs>) =>
  card.getByRole('list', { name: 'Remittances' }).locator(':scope > li')
export const notes = (card: ReturnType<typeof nrs>) =>
  card.getByRole('list', { name: 'Credit notes' }).locator(':scope > li')
export const paymentItems = (card: ReturnType<typeof nrs>) =>
  card.getByRole('list', { name: 'Payments' }).locator(':scope > li')

/** ⋯ Export schedule on a card; returns the CSV's name and text. */
export async function exportSchedule(page: Page, card: ReturnType<typeof nrs>) {
  await card.getByRole('button', { name: /^More actions for WHT to/ }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Export schedule' }).click()
  const file = await download
  return { name: file.suggestedFilename(), text: await readFile(await file.path(), 'utf8') }
}
