import type { Page } from '@playwright/test'
import { expectAccessible, expectNoSidewaysScroll } from './allocation-click'
import { entryRows, expect, JOURNALS, toastOf } from './ledger-views'

/*
 * Manual journals' e2e helpers (Finance slice 5): the sheet, its lines, saving and sending, and
 * the checks every screen gets (axe, no sideways scroll, nothing in a sheet scrolling sideways).
 */

export async function checked(page: Page) {
  // Toasts keep their theme when the class is flipped for the second axe run: let them leave.
  await expect(
    page.getByRole('region', { name: /^Notifications/ }).getByRole('listitem'),
  ).toHaveCount(0, { timeout: 15_000 })
  await expectAccessible(page)
  await expectNoSidewaysScroll(page)
  // The sheet and any table inside it mustn't scroll sideways either.
  const over = await page.getByRole('dialog').evaluateAll((dialogs) =>
    dialogs.flatMap((d) =>
      [d, ...d.querySelectorAll('*')]
        .filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowX))
        .filter((el) => el.scrollWidth - el.clientWidth > 1)
        .map((el) => el.tagName),
    ),
  )
  expect(over, 'something in the sheet scrolls sideways').toEqual([])
}

export const journalSheet = (page: Page) =>
  page.getByRole('dialog', { name: /^(New journal|Journal draft|Waiting for approval)/ })
export const lineOf = (page: Page, n: number) =>
  journalSheet(page).getByRole('group', { name: `Line ${n}`, exact: true })

/** A table cell on a computer, the card's side and one Amount on a phone. */
export async function typeAmount(
  page: Page,
  isPhone: boolean,
  n: number,
  side: 'debit' | 'credit',
  amount: string,
) {
  const line = lineOf(page, n)
  if (!isPhone) return line.getByRole('textbox', { name: `Line ${n} ${side}` }).fill(amount)
  await line.getByText(side === 'debit' ? 'Debit' : 'Credit', { exact: true }).click()
  await line.getByRole('textbox', { name: 'Amount' }).fill(amount)
}

export const amountBox = (page: Page, isPhone: boolean, n: number, side: 'debit' | 'credit') =>
  lineOf(page, n).getByRole('textbox', { name: isPhone ? 'Amount' : `Line ${n} ${side}` })

export const accountBox = (page: Page, n: number) =>
  lineOf(page, n).getByRole('combobox', { name: /account$/i })

export async function pickAccount(page: Page, n: number, code: string) {
  const box = accountBox(page, n)
  await expect(box).not.toHaveText('Loading accounts…')
  await box.click()
  await page.getByRole('combobox', { name: 'Search accounts' }).fill(code)
  await page.getByRole('option', { name: new RegExp(`^${code} `) }).click()
  await expect(box).toContainText(code)
}

export async function removeLine(page: Page, n: number) {
  await lineOf(page, n)
    .getByRole('button', { name: `More for line ${n}` })
    .click()
  await page.getByRole('menuitem', { name: 'Remove line' }).click()
}

/** Types the prepaid insurance journal (₦1,250,000.00) on the open sheet's two lines. */
export async function typeInsurance(page: Page, isPhone: boolean, description: string) {
  await journalSheet(page).getByLabel('Description').fill(description)
  await pickAccount(page, 1, '1240')
  await typeAmount(page, isPhone, 1, 'debit', '1250000')
  await pickAccount(page, 2, '1100-01')
  await expect(amountBox(page, isPhone, 2, 'credit')).toHaveValue('1,250,000.00')
  await expect(journalSheet(page).getByText('Balanced', { exact: true })).toBeVisible()
}

export const newJournalButton = (page: Page) =>
  page.getByRole('button', { name: 'New journal', exact: true }).first()

export const chip = (page: Page, name: RegExp) =>
  page.getByRole('group', { name: 'Source' }).getByRole('button', { name })

/** A draft's link on the Drafts or Waiting chip (table row or phone card). */
export const draftLink = (page: Page, description: string) =>
  page.getByRole('main').getByRole('link', { name: new RegExp(description) })

export async function save(page: Page) {
  await journalSheet(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(toastOf(page, 'Draft saved').first()).toBeVisible()
  await expect(page).toHaveURL(/journal=[0-9a-f-]{36}/)
}

export async function send(page: Page) {
  await journalSheet(page).getByRole('button', { name: 'Send for approval' }).click()
  const approval = page.getByRole('dialog', { name: 'Send for approval' })
  await expect(approval.getByText(/^Needs approval by /)).toBeVisible()
  await checked(page)
  await approval.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(page, /for approval/).first()).toBeVisible()
  await expect(journalSheet(page)).toBeHidden()
}

export async function close(page: Page) {
  await journalSheet(page).getByRole('button', { name: 'Close' }).click()
  await expect(journalSheet(page)).toBeHidden()
}

export async function openJournals(page: Page, companyId: string) {
  await page.goto(`${JOURNALS}?entity=${companyId}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Journals' })).toBeVisible()
  await expect(chip(page, /^All · \d+/)).toBeVisible({ timeout: 20_000 })
}

/** One line of a journal typed by `postJournal`: the credit side's amount fills itself. */
export type TypedLine = { code: string; debit?: string; other?: string }

/**
 * Types and sends a two-line journal for `companyId`, has the owner approve it from the inbox,
 * and returns its JE number from Journals → Manual.
 */
export async function postJournal(
  maker: Page,
  approver: Page,
  isPhone: boolean,
  companyId: string,
  description: string,
  [first, second]: [TypedLine, TypedLine],
): Promise<string> {
  await openJournals(maker, companyId)
  await newJournalButton(maker).click()
  await journalSheet(maker).getByLabel('Description').fill(description)
  for (const [n, l] of [
    [1, first],
    [2, second],
  ] as const) {
    await pickAccount(maker, n, l.code)
    if (l.other) {
      await lineOf(maker, n)
        .getByLabel('Company on the other side')
        .selectOption({ label: l.other })
    }
    if (l.debit) await typeAmount(maker, isPhone, n, 'debit', l.debit)
  }
  await expect(journalSheet(maker).getByText('Balanced', { exact: true })).toBeVisible()
  await send(maker)
  await approve(approver, new RegExp(`Post journal · ${description}`), /^Approve .* journal$/)
  await openJournals(maker, companyId)
  await chip(maker, /^Manual · \d+/).click()
  const row = entryRows(maker, isPhone).filter({ hasText: description })
  const link = row.getByRole('link', { name: /JE-\d{4}/ }).first()
  return (await link.textContent())?.match(/JE-\d{4}/)?.[0] ?? 'JE-?'
}

/** Opens a request in the approver's inbox and presses its approve button. */
export async function approve(approver: Page, request: RegExp, button: RegExp) {
  await approver.goto('/approvals')
  await approver.getByRole('link', { name: request }).first().click()
  await approver.getByRole('button', { name: button }).first().click()
  // Some approvals confirm first ("Start Lekki Pearl Estates Ltd's books?").
  const confirm = approver.getByRole('alertdialog')
  const toast = toastOf(approver, /./).first()
  await expect(confirm.or(toast).first()).toBeVisible()
  if (await confirm.isVisible()) await confirm.getByRole('button', { name: /^Approve/ }).click()
  await expect(toast).toBeVisible()
}

export const reverseSheet = (page: Page) =>
  page.getByRole('dialog', { name: /^Reverse JE-\d{4}\?$/ })

/** The entry's ⋯ → Reverse journal. */
export async function openReverse(page: Page) {
  await page.getByRole('button', { name: 'Journal actions' }).click()
  await page.getByRole('menuitem', { name: 'Reverse journal' }).click()
  await expect(reverseSheet(page)).toBeVisible()
}
