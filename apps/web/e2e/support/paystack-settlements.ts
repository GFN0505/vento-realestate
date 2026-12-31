import type { Page } from '@playwright/test'
import { expect, type PaystackFixture, state } from './paystack'
import { type Money, moneyKey } from './paystack-money'
import { runCommand } from './sign-in'

/*
 * Finance slice 13's e2e support (plan §9 "e2e"): Victoria Gardens' books started at last month's
 * end, then connected to the API's fake Paystack (`paystack-state … started`, then `connected`;
 * apps/api/src/test/e2e-paystack-settlements.ts). The fake pays out each Lagos day's payments in
 * one settlement, less its own fee (1.5% plus ₦100, capped at ₦2,000); a key with `short2000` in
 * it pays ₦2,000.00 short. Nothing here reaches Paystack.
 */

/** Starts Victoria's books, then connects it with a fresh key; `tag` scripts the fake. */
export function startedVictoria(fixture: PaystackFixture, tag = 'money'): Money {
  state(fixture, 'started')
  const key = moneyKey(tag)
  const world = state(fixture, 'connected', key) as unknown as Omit<Money, 'key'>
  return { ...world, key }
}

/** "31 Dec 2026" in Lagos, worked out when a test runs (a run can cross midnight). */
export const lagosToday = () =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date())

export const settlementsPanel = (page: Page) =>
  page.getByRole('dialog', { name: 'Paystack settlements' })

/** ⌘K's Go to Paystack settlements: the panel on the first company with a connection. */
export async function openSettlements(page: Page) {
  await page.goto('/settings/integrations')
  await expect(page.getByRole('heading', { level: 1, name: 'Integrations' })).toBeVisible()
  await runCommand(page, 'Go to Paystack settlements')
  await expect(settlementsPanel(page)).toBeVisible()
}

/** One settlement in the panel, by its day. */
export const settlementRow = (page: Page, day: string) =>
  settlementsPanel(page).getByRole('listitem', { name: `Settlement on ${day}` })

/** The panel's chips (*Flagged* · *All*). */
export const settlementsChip = (page: Page, name: 'Flagged' | 'All') =>
  settlementsPanel(page)
    .getByRole('group', { name: 'Show settlements' })
    .getByRole('button', { name, exact: true })

/** Month locking for the company: the checklist of the month it checks. */
export async function openChecklist(page: Page, company: { id: string }) {
  await page.goto(`/finance/accounting/month-locking?entity=${company.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Month locking' })).toBeVisible()
  const list = page.getByRole('list', { name: 'Checklist' })
  await expect(list).toBeVisible()
  return list
}

/** One checklist item still open, by its title ("Open: Paystack clearing"). */
export const openItem = (page: Page, title: string) =>
  page
    .getByRole('region', { name: 'Checklist' })
    .getByRole('listitem')
    .filter({ has: page.getByText(`Open: ${title}`, { exact: true }) })

/** One done item, behind the checklist's "12 done" (opened first). */
export async function doneItem(page: Page, title: string) {
  const region = page.getByRole('region', { name: 'Checklist' })
  const summary = region.getByText(/^\d+ done$/)
  const list = region.getByRole('list', { name: /^\d+ done$/ })
  if (!(await list.isVisible())) await summary.click()
  return list
    .getByRole('listitem')
    .filter({ has: page.getByText(`Done: ${title}`, { exact: true }) })
}
