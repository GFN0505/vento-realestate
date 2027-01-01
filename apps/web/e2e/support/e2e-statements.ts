import type { Locator, Page } from '@playwright/test'
import { expect, type PaystackFixture, state } from './paystack'

/*
 * Finance slice 14's e2e support (plan §9 "e2e"), on the `paystack` fixture and the world
 * `paystack-state … statements` makes (apps/api/src/test/e2e-statements.ts): Victoria Gardens'
 * books started at last month's end, money already in Wema ··6789 for the statement to link to,
 * and the day the world was made. The statement file is written here for that day, so the specs
 * never depend on the date the seed or the suite runs. The file is Wema's export shape (title rows
 * above the headings, day-first dates, a running balance and a closing row), as the fixture in
 * e2e/fixtures/statements is.
 */

type Sale = { id: string; sub: string; unit: string; nextDue: string | null }
type Receipt = { number: string; amount: string; reference: string }

export type StatementWorld = {
  /** The Lagos day the world was made ("2027-01-01"): every line is dated it. */
  today: string
  startOn: string
  /** Wema's balance in the books before the world's receipts. */
  opening: string
  wema: string
  victoria: string
  sales: Record<string, Sale>
  receipts: Partial<Record<'emeka' | 'halima1' | 'halima2', Receipt>>
}

export function statementWorld(fixture: PaystackFixture, kind: 'matching' | 'bare') {
  return state(fixture, 'statements', kind) as unknown as StatementWorld
}

export const saleOf = (world: StatementWorld, buyer: string): Sale => {
  const sale = world.sales[buyer]
  if (!sale) throw new Error(`${buyer} has no open sale at Victoria Gardens`)
  return sale
}

/** A receipt "recorded elsewhere" (the receipt screen) into Wema today, for Check again. */
export const receiptElsewhere = (
  fixture: PaystackFixture,
  unit: string,
  naira: string,
  reference: string,
) => state(fixture, 'statement-receipt', unit, naira, reference) as unknown as Receipt

/** One line of the file: money in (`credit`) or out (`debit`), in kobo-free naira text. */
export type FileLine = { narration: string; reference?: string; credit?: string; debit?: string }

/** "1500000.00" → kobo, digits only (no floats). */
const kobo = (naira: string) => {
  const [whole = '0', part = ''] = naira.replace(/,/g, '').split('.')
  return BigInt(whole) * 100n + BigInt(part.padEnd(2, '0').slice(0, 2))
}
const naira = (k: bigint): string => {
  if (k < 0n) return `-${naira(-k)}`
  const whole = (k / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${whole}.${(k % 100n).toString().padStart(2, '0')}`
}
const dayFirst = (iso: string) => iso.split('-').reverse().join('/')
const cell = (v: string) => (v.includes(',') ? `"${v}"` : v)

/** The bank's closing balance after `lines`, from `opening` ("41,497,650.00"). */
export function closingOf(opening: string, lines: readonly FileLine[]) {
  let b = kobo(opening)
  for (const l of lines) b += kobo(l.credit ?? '0') - kobo(l.debit ?? '0')
  return naira(b)
}

/** Wema's CSV export of `lines`, all on `day`, the running balance from `opening`. */
export function wemaCsv(day: string, opening: string, lines: readonly FileLine[]) {
  let b = kobo(opening)
  const rows = lines.map((l) => {
    b += kobo(l.credit ?? '0') - kobo(l.debit ?? '0')
    const money = (v?: string) => (v ? cell(naira(kobo(v))) : '')
    return [
      dayFirst(day),
      dayFirst(day),
      l.narration,
      l.reference ?? '',
      money(l.debit),
      money(l.credit),
      cell(naira(b)),
    ].join(',')
  })
  return [
    'Wema Bank Plc',
    'Account name,VICTORIA GARDENS DEV. LTD',
    'Account number,0123456789',
    `Period,${dayFirst(day)} to ${dayFirst(day)}`,
    '',
    'Trans Date,Value Date,Narration,Reference,Debit,Credit,Balance',
    ...rows,
    '',
    `Closing balance,,,,,,${cell(naira(b))}`,
    '',
  ].join('\n')
}

export const WEMA = 'Wema Bank ··6789'

/** Bank accounts → ⋯ on Wema ··6789 → Import statement. */
export async function openImport(page: Page, world: StatementWorld) {
  await page.goto(`/finance/bank-accounts?entity=${world.victoria}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Bank accounts' })).toBeVisible()
  await page.getByRole('button', { name: /^Actions for Wema Bank ··6789/ }).click()
  await page.getByRole('menuitem', { name: 'Import statement' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Import statement' })).toBeVisible()
}

/** Chooses the file on the Upload step. */
export async function chooseFile(page: Page, name: string, csv: string) {
  await page
    .getByLabel(/Choose (another )?file/)
    .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(csv) })
}

/**
 * Imports `csv` from Bank accounts on a first import (Map columns: the bank's headings found
 * by their names), through Preview's "Import N lines", onto the matching page.
 */
export async function importFirst(page: Page, world: StatementWorld, name: string, csv: string) {
  await openImport(page, world)
  await chooseFile(page, name, csv)
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByRole('heading', { name: /Map columns|Match the columns/ })).toBeVisible()
  await page.getByRole('button', { name: 'Check lines' }).click()
  await importFromPreview(page)
}

/** Preview → "Import N lines" → the matching page. */
export async function importFromPreview(page: Page) {
  const button = page.getByRole('button', { name: /^Import \d+ lines?$/ })
  await expect(button).toBeEnabled({ timeout: 20_000 })
  await button.click()
  await expect(page.getByRole('heading', { level: 1, name: 'Match bank statement' })).toBeVisible({
    timeout: 20_000,
  })
}

/** The statement's tab, by its word ("Exact · 2"). */
export const tab = (page: Page, name: 'Exact' | 'Check' | 'Unmatched' | 'Debits' | 'Done') =>
  page
    .getByRole('navigation', { name: 'Statement lines by tab' })
    .getByRole('button', { name: new RegExp(`^${name} · \\d+$`) })

export async function openTab(page: Page, name: Parameters<typeof tab>[1], count?: number) {
  const t = tab(page, name)
  if (count !== undefined) await expect(t).toHaveAccessibleName(`${name} · ${count}`)
  await t.click()
  await expect(t).toHaveAttribute('aria-current', 'page')
}

/** A line on the open tab, by its narration: a table row on a computer, a card on a phone. */
export const lineRow = (page: Page, narration: string): Locator =>
  page
    .getByRole('main')
    .getByRole('row')
    .or(page.getByRole('main').getByRole('list', { name: 'Statement lines' }).getByRole('listitem'))
    .filter({ hasText: narration })

/** The sheet over a line ("₦250,000.00 · 1 Jan 2027"). */
export const lineSheet = (page: Page) => page.getByRole('dialog', { name: /^−?₦[\d,.]+ · / })

export const notBuyerSheet = (page: Page) =>
  page.getByRole('dialog', { name: /^(Not buyer money|Record bank item)$/ })

/** "1 Jan 2027" for an ISO day. */
export const dayText = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${iso}T00:00:00Z`))

/** The statement's ⋯ (in the title row on a phone, beside the bulk button from `md`). */
export async function statementMenu(page: Page, item: 'Check again' | 'Undo import') {
  await page
    .getByRole('button', { name: 'More actions for this statement' })
    .filter({ visible: true })
    .click()
  await page.getByRole('menuitem', { name: item }).click()
}

export const phoneOf = (page: Page) => (page.viewportSize()?.width ?? 0) < 768
