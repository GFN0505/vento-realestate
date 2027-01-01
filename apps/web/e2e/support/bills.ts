import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'
import { expectAccessible, expectNoSidewaysScroll } from './allocation-click'
import { runFixture } from './fixtures'
import { toastOf } from './land'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Vendor bills' e2e support (Finance slice 8), on the `bills` fixture (apps/api/src/test/
 * e2e-bills.ts). Phones are 375 px wide. Each test makes its own fixture (about 10 s).
 */

export { expect, runFixture, toastOf }

type Person = { email: string; name: string; totpSecret?: string }
type Ref = { id: string; number: string; total: string; invoice: string }
type Role =
  | 'owner'
  | 'officer'
  | 'finance'
  | 'viewer'
  | 'pm'
  | 'projectFinance'
  | 'parkviewFinance'
  | 'sales'

export type BillsFixture = {
  organizationId: string
  password: string
  entities: Record<'victoria' | 'parkview' | 'lekki', { id: string; name: string }>
  members: Record<Role, Person>
  projects: Record<string, string>
  today: string
  startOn: string
  lockedThrough: string
  vendors: Record<'bua' | 'roofing' | 'bayo' | 'steel' | 'lekkiSupplies' | 'piling' | 'ade', string>
  pos: Record<string, { id: string; reference: string }>
  billingPo: { id: string; reference: string; grns: string[] }
  bills: Record<
    'approved' | 'overdue' | 'draft' | 'waiting' | 'smallBusiness' | 'voided' | 'cameBack',
    Ref
  >
}

/**
 * The local bucket's CORS names ports 5173 and 5193 only (docker-compose.yml). On any other web
 * port the upload goes through Playwright, which adds the header the bucket would send.
 */
async function allowUploads(page: Page) {
  const port = process.env.E2E_WEB_PORT
  if (!port || port === '5173' || port === '5193') return
  await page.route('http://localhost:9000/**', async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      headers: {
        ...response.headers(),
        'access-control-allow-origin': `http://localhost:${port}`,
        'access-control-expose-headers': 'ETag',
      },
    })
  })
}

export const test = base.extend<{
  fixture: BillsFixture
  signIn: (role: Role) => Promise<Page>
}>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<BillsFixture>('bills'))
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
      await allowUploads(page)
      await signInAs(page, fixture.members[role], fixture.password)
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

export const isPhone = (info: { project: { name: string } }) => info.project.name === 'mobile'

/** axe in light and dark, no sideways scroll, once any toast has left. */
export async function checked(page: Page) {
  await expect(
    page.getByRole('region', { name: /^Notifications/ }).getByRole('listitem'),
  ).toHaveCount(0, { timeout: 15_000 })
  await expectAccessible(page)
  await expectNoSidewaysScroll(page)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-11-01" → "1 Nov 2026", as the app writes a day. */
export function dayText(day: string): string {
  const [y, m, d] = day.split('-')
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`
}

/** The month an ISO day falls in, as the app words it: `'2026-11-30'` → `'November'`. */
export function monthOf(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })
}

/** A day `n` days from an ISO day. */
export function plusDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export const INVOICE_PDF = {
  name: 'BUA-invoice.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
  ),
}

export async function openBill(page: Page, id: string, number: string) {
  await page.goto(`/finance/bills/${id}`)
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(number) })).toBeVisible()
}

export async function newBill(page: Page, companyId: string, more = '') {
  await page.goto(`/finance/bills/new?entity=${companyId}${more}`)
  await expect(page.getByRole('heading', { level: 1, name: 'New bill' })).toBeVisible()
}

/** Types the vendor's name in New bill's picker and chooses it. */
export async function pickVendor(page: Page, name: string) {
  await page.getByLabel('Who sent the invoice?').fill(name.slice(0, 8))
  await page
    .getByRole('list', { name: 'Vendors found' })
    .getByRole('button', { name: new RegExp(name.replace('.', '\\.')) })
    .click()
}

export const line = (page: Page, n: number) => page.locator('form ol > li').nth(n - 1)

export async function attachInvoice(page: Page) {
  await page.getByLabel(/^Choose file/).setInputFiles(INVOICE_PDF)
  await expect(page.getByText('BUA-invoice.pdf').first()).toBeVisible()
  await expect(page.getByText('Wait for the invoice to finish uploading.')).toHaveCount(0)
}

export async function typeInvoice(
  page: Page,
  v: { number?: string; total?: string; date?: string },
) {
  if (v.number !== undefined) await page.getByLabel('Invoice number').fill(v.number)
  if (v.date !== undefined) await page.getByLabel('Invoice date').fill(v.date)
  if (v.total !== undefined) await page.getByLabel('Invoice total, with VAT').fill(v.total)
}

export const saveDraft = (page: Page) => page.getByRole('button', { name: 'Save draft' })
export const sendButton = (page: Page) =>
  page.getByRole('button', { name: 'Send for approval', exact: true })

export const sendSheet = (page: Page) => page.getByRole('dialog', { name: 'Send for approval' })

/** The shared sheet: who approves, Why?, send. */
export async function confirmSend(page: Page, why = 'Checked against the delivery notes') {
  const sheet = sendSheet(page)
  await expect(sheet.getByText(/^Needs approval by /)).toBeVisible()
  await sheet.getByRole('textbox', { name: /why/i }).fill(why)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet).toBeHidden()
}

export const voidSheet = (page: Page, number: string) =>
  page.getByRole('dialog', { name: `Void ${number}?` })

export async function openVoid(page: Page, number: string) {
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Void bill' }).click()
  await expect(voidSheet(page, number)).toBeVisible()
}
