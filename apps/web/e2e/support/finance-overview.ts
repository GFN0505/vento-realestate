import {
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test'
import type { AllocationsFixture } from './allocations'
import { runFixture } from './fixtures'
import { toastOf } from './land'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Finance overview e2e support (Finance slice 1, J-FIN-12): the allocations fixture with its
 * `finance-overview` option. Tunde Bakare (Lekki Pearl C-09, Lekki Pearl Estates Ltd) is
 * ₦12,600,000.00 behind at 61–90 days; Adaeze Okonkwo (Victoria Gardens Dev. Ltd) has an
 * instalment due in 3 days; this month holds Adaeze's, Chidi's (GBP) and Kelechi's receipts
 * (₦6m held), and one of Tunde's is in last month. Ikoyi Crest Ltd has nothing. Bisi Lawal is
 * Finance limited to Victoria Gardens Dev. Ltd; Chioma Obi is a Viewer. Phones are 375 px wide.
 */

export { expect, toastOf }

type Person = { email: string; name: string; totpSecret?: string }

export type FinanceOverviewFixture = Omit<AllocationsFixture, 'members' | 'entities'> & {
  entities: Record<'victoria' | 'parkview' | 'lekki' | 'ikoyi', { id: string; name: string }>
  members: AllocationsFixture['members'] & { limitedFinance: Person; viewer: Person }
  finance: {
    lastMonth: { receivedOn: string; amount: string }
    dueSoon: { dueOn: string; amount: string }
  }
}

type Role = keyof FinanceOverviewFixture['members']

export const test = base.extend<{
  fixture: FinanceOverviewFixture
  signIn: (role: Role) => Promise<Page>
}>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<FinanceOverviewFixture>('allocations', 'finance-overview'))
  },
  signIn: async ({ browser, fixture }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    await use(async (role) => {
      const context = await browser.newContext({ ...testInfo.project.use })
      contexts.push(context)
      const page = await context.newPage()
      if (testInfo.project.name === 'mobile')
        await page.setViewportSize({ width: 375, height: 812 })
      await stubTiles(page)
      const member = fixture.members[role]
      if (!member) throw new Error(`No ${role} in the finance overview fixture`)
      await signInAs(page, member, fixture.password)
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

export const tileOf = (page: Page, name: 'Collected this month' | 'Owed to you') =>
  page.getByRole('group', { name })

/** The exact figure a tile reads out ("₦82,046,000.00"): its value's hover title. */
export async function exactOf(tile: Locator): Promise<string> {
  const title = await tile
    .getByTitle(/^(About )?₦[\d,]+\.\d{2}$/)
    .first()
    .getAttribute('title')
  if (!title) throw new Error('The tile has no exact figure')
  return title.replace(/^About /, '')
}

/** "₦12,600,000.00" → "₦12,600,000", as list headers say naira (whole, rounded half up). */
export function wholeNairaOf(exact: string): string {
  const [whole = '', kobo = '00'] = exact.replace('₦', '').split('.')
  const n = BigInt(whole.replaceAll(',', '')) + (Number(kobo) >= 50 ? 1n : 0n)
  return `₦${n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
}

/** A buyer's row: a table row on a computer, a card on a phone. */
export function owedRowOf(page: Page, buyer: string, phone: boolean): Locator {
  return phone
    ? page
        .getByRole('list', { name: 'Buyers who owe' })
        .getByRole('listitem')
        .filter({ hasText: buyer })
    : page.getByRole('row').filter({ hasText: buyer })
}

/** Today in Lagos, "2026-12-23". */
export const lagosToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())

/** Waits for the list's answer to a filter before reading it (the list dims meanwhile). */
export const owedAnswer = (page: Page) => page.waitForResponse(/\/rpc\/finance\/owed\/list/)
