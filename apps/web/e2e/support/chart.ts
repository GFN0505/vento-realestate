import {
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test'
import type { FinanceOverviewFixture } from './finance-overview'
import { runFixture } from './fixtures'
import { toastOf } from './land'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Chart of accounts e2e support (Finance slice 2 PR 5): the finance overview fixture with its
 * `ledger` option. The organization is internal, so `finance.ledger` is on, and nobody has opened
 * Accounting yet: the first list copies the template ("Your chart is ready"). Four companies (one
 * empty), each company's bank accounts (Parkview's in pounds), Aisha Bello (Finance, every company),
 * Bisi Lawal (Finance, Victoria Gardens Dev. Ltd only), Chioma Obi (Viewer) and Yinka Afolabi
 * (Finance, limited to Victoria Gardens Phase 2). Phones are 375 px wide.
 */

export { expect, toastOf }

type Person = { email: string; name: string; totpSecret?: string }

export type ChartFixture = FinanceOverviewFixture & {
  members: FinanceOverviewFixture['members'] & { projectFinance: Person }
}

type Role = keyof ChartFixture['members']

export const test = base.extend<{
  fixture: ChartFixture
  signIn: (role: Role) => Promise<Page>
}>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<ChartFixture>('allocations', 'ledger'))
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
      if (!member) throw new Error(`No ${role} in the chart fixture`)
      await signInAs(page, member, fixture.password)
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

export const CHART_PATH = '/finance/accounting/chart'

/** Waits for the chart's list to answer (search, chips, class, Undo). */
export const chartAnswer = (page: Page) =>
  page.waitForResponse((r) => r.url().includes('/rpc/accounting/chart/list') && r.ok())

/** One class's card: "Costs". */
export const classOf = (page: Page, name: string): Locator =>
  page.getByRole('region', { name: new RegExp(`^${name}`) })

/** An account's row (table row on a computer, card on a phone) by its code. */
export function accountOf(page: Page, code: string, phone: boolean): Locator {
  const row = phone ? page.getByRole('listitem') : page.getByRole('row')
  return row.filter({ has: page.getByText(code, { exact: true }) })
}

/** Opens an account's ⋯. */
export async function menuOf(page: Page, label: string) {
  await page.getByRole('button', { name: `Actions for ${label}` }).click()
  return page.getByRole('menu')
}

export const sheetOf = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name })

/** Runs a ⌘K command by its exact label. */
export async function command(page: Page, name: string) {
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  const palette = page.getByRole('dialog', { name: 'Search or run a command' })
  await palette.getByRole('combobox').fill(name)
  await palette
    .getByRole('option')
    .filter({ hasText: new RegExp(`^${name}(?![ a-z])`) })
    .click()
}

/** The ⌘K options for a query, the palette left open. */
export async function commandOptions(page: Page, query: string) {
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  const palette = page.getByRole('dialog', { name: 'Search or run a command' })
  await palette.getByRole('combobox').fill(query)
  return palette.getByRole('option')
}

/** The button with this name that's on screen (Add account is in the header or, on phones, stuck at the foot). */
export const visible = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole('button', { name }).locator('visible=true').first()

/** The Undo on the toast that says `text` (another toast's Undo may still be up). */
export const undoOn = (page: Page, text: string) =>
  page
    .getByRole('region', { name: /^Notifications/ })
    .getByRole('listitem')
    .filter({ hasText: text })
    .getByRole('button', { name: 'Undo' })

/* Gap tests: the server called directly as the signed-in person (what the UI hides, it must refuse). */

export type ChartRowLite = {
  id: string
  code: string
  name: string
  version: number
  archived: boolean
  off: string[]
  roles: string[]
  bankAccount: { id: string; entityId: string; label: string } | null
}

export type RpcAnswer = { status: number; code?: string; message?: string; body: unknown }

/** One RPC call with the page's session. Errors come back as data, never thrown. */
export async function rpc(page: Page, path: string, input: unknown): Promise<RpcAnswer> {
  const response = await page.request.post(`/rpc/${path}`, { data: { json: input } })
  const parsed = (await response.json().catch(() => null)) as { json?: unknown } | null
  const body = parsed?.json
  const error = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  return {
    status: response.status(),
    code: typeof error.code === 'string' ? error.code : undefined,
    message: typeof error.message === 'string' ? error.message : undefined,
    body,
  }
}

/** Every account (archived too) as the person sees it; the first call also copies the template. */
export async function chartRows(page: Page, entityId?: string): Promise<ChartRowLite[]> {
  const answer = await rpc(page, 'accounting/chart/list', { show: 'all', pageSize: 100, entityId })
  if (answer.status !== 200) throw new Error(`chart list answered ${answer.status}`)
  return (answer.body as { items: ChartRowLite[] }).items
}

export function rowOf(rows: readonly ChartRowLite[], code: string): ChartRowLite {
  const row = rows.find((r) => r.code === code)
  if (!row) throw new Error(`No account ${code} in the chart`)
  return row
}

/** The first of a bank account's own ledger accounts ("1100-01"). */
export function bankChild(rows: readonly ChartRowLite[]): ChartRowLite {
  const row = rows.find((r) => r.bankAccount !== null)
  if (!row) throw new Error('No bank account has its own ledger account')
  return row
}

/** The account with a posting role (2200 holds buyer money). */
export const roleAccount = (rows: readonly ChartRowLite[]) => rowOf(rows, '2200')

/** True on a phone-sized project. */
export const onPhone = (testInfo: { project: { name: string } }) =>
  testInfo.project.name === 'mobile'
