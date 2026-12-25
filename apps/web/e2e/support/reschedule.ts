import type { Locator, Page } from '@playwright/test'
import { phone } from './allocation-click'
import { expect, openSale, toastOf } from './allocations'
import { allEmails, type Mail } from './mailbox'
import { notAskRow } from './not-ask-row'
import { sheetOf } from './overdue'
import { sql } from './sql'

/*
 * Reschedule e2e support (Sales slice 8 PR 7, J-SAL-05): the allocations fixture with its
 * `reschedules` option, which is `endings` plus Adaeze Okonkwo's ₦345,831.00 part payment on
 * instalment 8. Tunde Bakare (Lekki Pearl C-09, ₦4,200,000.00 a month, overdue) is the main
 * sale; Chidi Eze (Parkview B-02) is on a pound plan.
 */

export { phone }
export const REQUEST_NOTE = 'Salary delayed until February; can pay ₦2.5m a month from then.'

export const moreOf = (page: Page) => page.getByRole('button', { name: /^More actions for SUB-/ })

export const rescheduleSheet = (page: Page) => sheetOf(page, 'Reschedule plan')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Today in Lagos as the product writes dates: "23 Dec 2026". */
export function todayText(now = new Date()): string {
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(now)
  return `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`
}

/** A schedule table (a table from 768 px, a list on phones) by its caption, e.g. "New schedule". */
export function scheduleOf(scope: Page | Locator, caption: string, testInfo: PhoneInfo): Locator {
  return scope.getByRole(phone(testInfo) ? 'list' : 'table', { name: caption })
}

type PhoneInfo = { project: { name: string } }

/** One row of a schedule table, by what it says (a table row, or a list item on phones). */
export function rowsOf(table: Locator, testInfo: PhoneInfo): Locator {
  return table.getByRole(phone(testInfo) ? 'listitem' : 'row')
}

/** Opens a sale and its Reschedule plan sheet from ⋯. */
export async function openReschedule(page: Page, buyer: string, form = true): Promise<Locator> {
  await openSale(page, buyer)
  await moreOf(page).click()
  await page.getByRole('menuitem', { name: 'Reschedule plan' }).click()
  const sheet = rescheduleSheet(page)
  await expect(sheet).toBeVisible()
  // The form has arrived once its fields are there (the sheet reads the live rows first).
  if (form) await expect(sheet.getByLabel('New months')).toBeVisible()
  return sheet
}

/** Fills Why? and sends; waits for the toast and the sheet to close. */
export async function sendRequest(page: Page, sheet: Locator, note = REQUEST_NOTE) {
  await sheet.getByLabel('Why?').fill(note)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(page, /^Sent to .+ for approval/)).toBeVisible()
  await expect(sheet).toBeHidden()
}

/** Opens the waiting request on Approvals from the inbox, (titled "Reschedule SUB-…"; one waits per test). */
export async function openRequest(page: Page, tab = '', canApprove = true) {
  await page.goto(`/approvals${tab}`)
  await expect(page).toHaveURL(/\/approvals/)
  await page
    .getByRole('link', { name: /Reschedule SUB-/ })
    .first()
    .click()
  if (canApprove) {
    await expect(page.getByRole('button', { name: 'Approve new schedule' })).toBeVisible()
  }
}

/** Approves the open request; the engine's notice (or the reschedule's own) shows as a toast. */
export async function approveRequest(page: Page, notice: RegExp | string) {
  await page.getByRole('button', { name: 'Approve new schedule' }).click()
  await expect(toastOf(page, notice)).toBeVisible()
}

/** Aisha records a receipt on a sale she has open: the money lands on its next instalments. */
export async function recordReceipt(page: Page, amount: string, shown: string, reference: string) {
  await page.getByRole('button', { name: 'Record receipt' }).first().click()
  const sheet = page.getByRole('dialog', { name: 'Record receipt' })
  await sheet.getByLabel('Amount').fill(amount)
  await sheet.getByLabel('Reference').fill(reference)
  await sheet.getByRole('button', { name: `Record ${shown} receipt` }).click()
  await expect(toastOf(page, /RCT-\d{4} · .+ recorded/)).toBeVisible()
  await expect(sheet).toBeHidden()
  // Closing the sheet steps the address back: let that finish before going anywhere else.
  await expect(page).not.toHaveURL(/sheet=/)
}

/**
 * The new-schedule email to a buyer, once it has arrived. The dev mailbox is shared by every
 * test (the same buyer address in each organization), so it is found by the organization's name
 * in its subject, which is made fresh for each test.
 */
export async function scheduleEmail(to: string, organizationName: string): Promise<Mail> {
  let found: Mail | undefined
  await expect
    .poll(
      async () => {
        found = (await allEmails(to)).find(
          (m) => m.tag === 'reschedule' && m.subject.startsWith(`${organizationName}:`),
        )
        return found !== undefined
      },
      { message: `the new-schedule email to ${to}`, timeout: 20_000 },
    )
    .toBe(true)
  if (!found) throw new Error(`No new-schedule email for ${to}`)
  return found
}

/** ⌘K's Reschedule plan: on a sale it carries the sale's number ("Reschedule plan SUB-0003"). */
export async function runReschedulePalette(page: Page) {
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  await page
    .getByRole('option', { name: /^Reschedule plan/ })
    .filter(notAskRow)
    .click()
}

/**
 * Pads a sale's Activity with older copies of its own events (SQL, triggers off), so the card has
 * more than one page and **Show more** is there to click. Approval and reschedule lines are left
 * out, so the newest reschedule event stays the one that offers Ask again.
 */
export function padActivity(organizationId: string, saleId: string, copies: number) {
  sql(
    `insert into audit_events (organization_id, actor_user_id, actor_name, action, target_type, target_id, target_label, before, after, metadata, created_at, updated_at)
     select e.organization_id, e.actor_user_id, e.actor_name, e.action, e.target_type, e.target_id, e.target_label, e.before, e.after, e.metadata,
            e.created_at - (n || ' days')::interval, e.created_at - (n || ' days')::interval
     from audit_events e cross join generate_series(1, $3::int) n
     where e.organization_id = $1 and e.target_id = $2
       and e.action not like 'approval.%' and e.action not like 'sales.schedule%'`,
    [organizationId, saleId, copies],
  )
}
