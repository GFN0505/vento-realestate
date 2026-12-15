import type { Locator, Page } from '@playwright/test'
import { phone } from './allocation-click'

/*
 * Overdue buyers e2e support (Sales slice 7, J-SAL-04): the allocations fixture with its
 * `overdue` option, so Tunde Bakare (Lekki Pearl C-09) is ₦12,600,000.00 behind at 61–90 days,
 * was reminded yesterday, and promised Grace on a call today to pay today.
 */

export { phone }

const lagos = (now: Date, part: 'hour' | 'day') =>
  new Intl.DateTimeFormat(part === 'day' ? 'en-CA' : 'en-GB', {
    timeZone: 'Africa/Lagos',
    ...(part === 'day' ? {} : { hour: 'numeric', hourCycle: 'h23' as const }),
  }).format(now)

/** Reminders are refused from 20:00 to 08:00 Lagos (decision 0052): the spec says which it saw. */
export function inQuietHours(now = new Date()): boolean {
  const hour = Number(lagos(now, 'hour'))
  return hour < 8 || hour >= 20
}

export const QUIET_HOURS =
  'Reminders aren’t sent between 8pm and 8am Lagos time. Send them after 8am.'

/** Today in Lagos plus `days`, as the date field takes it ("2026-12-20"). */
export function lagosDayPlus(days: number, now = new Date()): string {
  const today = lagos(now, 'day')
  return new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "2026-12-20" → "20 Dec". */
export const dayMonth = (iso: string) =>
  `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`

/** Tunde's row: a table row on a computer, a card on a phone. */
export function overdueRowOf(
  page: Page,
  buyer: string,
  testInfo: { project: { name: string } },
): Locator {
  return phone(testInfo)
    ? page
        .getByRole('list', { name: 'Overdue buyers' })
        .getByRole('listitem')
        .filter({ hasText: buyer })
    : page.getByRole('row').filter({ hasText: buyer })
}

/** A phone that can share: records what was shared instead of opening a share sheet. */
export async function stubShare(page: Page) {
  await page.addInitScript(() => {
    const shared: string[] = []
    Object.assign(window, { __shared: shared })
    navigator.canShare = () => true
    navigator.share = async (data?: ShareData) => {
      shared.push(data?.text ?? data?.files?.[0]?.name ?? '')
    }
  })
}

export const sharedOn = (page: Page) =>
  page.evaluate(() => (window as unknown as { __shared: string[] }).__shared)

export const sheetOf = (page: Page, name: string) => page.getByRole('dialog', { name })
