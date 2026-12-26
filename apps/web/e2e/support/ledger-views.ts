import type { Locator, Page } from '@playwright/test'
import { test as base, type ChartFixture } from './chart'
import { runFixture } from './fixtures'

/*
 * The ledger views' e2e support (Finance slice 4), on the `ledger-views` allocations fixture
 * (apps/api/src/test/e2e-ledger-views.ts): Victoria Gardens Dev. Ltd's books started and filled
 * with 61 entries, Lekki Pearl's opening balances waiting, Parkview not started. Kemi Ade has
 * Accounting and Finance view only.
 */

export { command, commandOptions, expect, toastOf } from './chart'

type Entry = { id: string; number: string }
export type LedgerViewsFixture = ChartFixture & {
  members: ChartFixture['members'] & { auditor: { email: string; name: string } }
  views: {
    companies: Record<'victoria' | 'lekki' | 'parkview', { id: string; name: string }>
    reversed: Entry & { receipt: string; mirrorNumber: string }
    standing: Entry & { receipt: string; sale: string }
    opening: Entry
    big: Entry
    late: Entry
    total: number
  }
}

export const test = base.extend<{ fixture: LedgerViewsFixture }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<LedgerViewsFixture>('allocations', 'ledger-views'))
  },
})

export const JOURNALS = '/finance/accounting/journals'

/** The list's entries: table rows on a computer, cards on a phone. */
export function entryRows(page: Page, phone: boolean): Locator {
  const rows = phone
    ? page.getByRole('list', { name: 'Journal entries' }).getByRole('listitem')
    : page.getByRole('table', { name: 'Journal entries' }).getByRole('row')
  return rows.filter({ has: page.getByRole('link', { name: /JE-\d{4}/ }) })
}

/** One entry's row, by its number. */
export const entryRow = (page: Page, phone: boolean, number: string) =>
  entryRows(page, phone).filter({
    has: page.getByRole('link', { name: new RegExp(`^${number}\\b`) }),
  })

/** Opens an entry from the list. */
export async function openEntry(page: Page, phone: boolean, number: string) {
  await entryRow(page, phone, number)
    .getByRole('link', { name: new RegExp(`^${number}\\b`) })
    .click()
  await page.getByRole('heading', { level: 1, name: new RegExp(`^${number} · `) }).waitFor()
}

/** Fails a procedure until `release()`: queries retry once, so one failure wouldn't show. */
export async function failing(page: Page, procedure: string) {
  let on = true
  await page.route(`**/rpc/${procedure}`, (route) =>
    on
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"json":{"code":"INTERNAL_SERVER_ERROR","status":500,"message":"Server error"}}',
        })
      : route.continue(),
  )
  return () => {
    on = false
  }
}

/** Opens the period picker and clicks one of its presets. */
export async function pickPeriod(page: Page, preset: string) {
  await page.getByRole('button', { name: /^Period: / }).click()
  await page
    .getByRole('dialog', { name: 'Period' })
    .getByRole('button', { name: preset, exact: true })
    .click()
}
