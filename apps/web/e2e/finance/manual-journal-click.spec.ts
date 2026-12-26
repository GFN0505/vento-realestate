import type { Locator, Page } from '@playwright/test'
import { expectAccessible, expectNoSidewaysScroll, phone } from '../support/allocation-click'
import { command, entryRows, expect, JOURNALS, test, toastOf } from '../support/ledger-views'

// J-FIN-11, the journal part, clicked through (Finance slice 5 PR 3; PR 4 adds Reverse journal):
// Aisha (Finance) starts a journal from Journals, uses every line action, saves, discards,
// sends, cancels and sends again; the owner approves and it posts as a JE she opens. Drafts and
// Waiting for approval chips, the leave guards, stale Reload, Try again and ⌘K New journal.
// 1280 px and 375 px, axe in light and dark, no sideways scroll.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

async function checked(page: Page) {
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

const journalSheet = (page: Page) =>
  page.getByRole('dialog', { name: /^(New journal|Journal draft|Waiting for approval)/ })
const lineOf = (page: Page, n: number) =>
  journalSheet(page).getByRole('group', { name: `Line ${n}`, exact: true })

/** A table cell on a computer, the card's side and one Amount on a phone. */
async function typeAmount(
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

const amountBox = (page: Page, isPhone: boolean, n: number, side: 'debit' | 'credit') =>
  lineOf(page, n).getByRole('textbox', { name: isPhone ? 'Amount' : `Line ${n} ${side}` })

const accountBox = (page: Page, n: number) =>
  lineOf(page, n).getByRole('combobox', { name: /account$/i })

async function pickAccount(page: Page, n: number, code: string) {
  const box = accountBox(page, n)
  await expect(box).not.toHaveText('Loading accounts…')
  await box.click()
  await page.getByRole('combobox', { name: 'Search accounts' }).fill(code)
  await page.getByRole('option', { name: new RegExp(`^${code} `) }).click()
  await expect(box).toContainText(code)
}

async function removeLine(page: Page, n: number) {
  await lineOf(page, n)
    .getByRole('button', { name: `More for line ${n}` })
    .click()
  await page.getByRole('menuitem', { name: 'Remove line' }).click()
}

/** Types the prepaid insurance journal (₦1,250,000.00) on the open sheet's two lines. */
async function typeInsurance(page: Page, isPhone: boolean, description: string) {
  await journalSheet(page).getByLabel('Description').fill(description)
  await pickAccount(page, 1, '1240')
  await typeAmount(page, isPhone, 1, 'debit', '1250000')
  await pickAccount(page, 2, '1100-01')
  await expect(amountBox(page, isPhone, 2, 'credit')).toHaveValue('1,250,000.00')
  await expect(journalSheet(page).getByText('Balanced', { exact: true })).toBeVisible()
}

const newJournalButton = (page: Page) =>
  page.getByRole('button', { name: 'New journal', exact: true }).first()

const chip = (page: Page, name: RegExp) =>
  page.getByRole('group', { name: 'Source' }).getByRole('button', { name })

/** A draft's link on the Drafts or Waiting chip (table row or phone card). */
const draftLink = (page: Page, description: string) =>
  page.getByRole('main').getByRole('link', { name: new RegExp(description) })

async function save(page: Page) {
  await journalSheet(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(toastOf(page, 'Draft saved').first()).toBeVisible()
  await expect(page).toHaveURL(/journal=[0-9a-f-]{36}/)
}

async function send(page: Page) {
  await journalSheet(page).getByRole('button', { name: 'Send for approval' }).click()
  const approval = page.getByRole('dialog', { name: 'Send for approval' })
  await expect(approval.getByText(/^Needs approval by /)).toBeVisible()
  await checked(page)
  await approval.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(page, /for approval/).first()).toBeVisible()
  await expect(journalSheet(page)).toBeHidden()
}

async function close(page: Page) {
  await journalSheet(page).getByRole('button', { name: 'Close' }).click()
  await expect(journalSheet(page)).toBeHidden()
}

async function openJournals(page: Page, companyId: string) {
  await page.goto(`${JOURNALS}?entity=${companyId}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Journals' })).toBeVisible()
  await expect(chip(page, /^All · \d+/)).toBeVisible({ timeout: 20_000 })
}

test('Aisha posts a manual journal: draft, send, the owner approves, the JE opens', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { victoria } = fixture.views.companies
  const description = 'Prepaid site insurance, Jan to Jun 2027'
  const aisha = await signIn('finance')
  await openJournals(aisha, victoria.id)

  await newJournalButton(aisha).click()
  await expect(journalSheet(aisha).getByRole('heading', { name: 'New journal' })).toBeVisible()
  if (!isPhone) await expect(journalSheet(aisha).getByLabel('Description')).toBeFocused()
  await checked(aisha)
  await typeInsurance(aisha, isPhone, description)
  await checked(aisha)
  await testInfo.attach('journal-sheet', {
    body: await aisha.screenshot(),
    contentType: 'image/png',
  })

  await save(aisha)
  await close(aisha)
  await chip(aisha, /^Drafts · 1$/).click()
  await expect(aisha.getByText('Journals get their JE number when they post.')).toBeVisible()
  await checked(aisha)
  await draftLink(aisha, description).click()
  await expect(
    journalSheet(aisha).getByRole('heading', { name: /^Journal draft · drafted by Aisha/ }),
  ).toBeVisible()

  await send(aisha)
  await chip(aisha, /^Waiting for approval · 1$/).click()
  await checked(aisha)
  await draftLink(aisha, description).click()
  const waiting = journalSheet(aisha)
  await expect(waiting.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible()
  await expect(waiting.getByRole('button', { name: 'Cancel request' })).toBeVisible()
  await expect(waiting.getByRole('button', { name: 'Save draft' })).toHaveCount(0)
  await expect(waiting.getByRole('textbox')).toHaveCount(0)
  await checked(aisha)
  await close(aisha)

  // The owner approves from the inbox, with the lines in front of them.
  const owner = await signIn('owner')
  await owner.goto('/approvals')
  await owner.getByRole('link', { name: new RegExp(`Post journal · ${description}`) }).click()
  await expect(owner.getByText('Dr 1240 Prepayments').first()).toBeVisible()
  await checked(owner)
  // The inbox prints whole naira without the kobo, as for every approval.
  await owner
    .getByRole('button', { name: /^Approve ₦1,250,000(\.00)? journal$/ })
    .first()
    .click()
  // The toast names the entry (plan §1 and §5). Soft, so the rest of the journey still runs.
  await expect.soft(toastOf(owner, /^JE-\d{4} posted for Victoria Gardens/).first()).toBeVisible()

  await openJournals(aisha, victoria.id)
  await expect(chip(aisha, /^Waiting for approval · 0$/)).toBeVisible()
  await chip(aisha, /^Manual · \d+/).click()
  // Newest first: today's journal heads the list.
  const row = entryRows(aisha, isPhone).filter({ hasText: description })
  await expect(row).toHaveCount(1)
  const link = row.getByRole('link', { name: /JE-\d{4}/ }).first()
  const number = (await link.textContent())?.match(/JE-\d{4}/)?.[0] ?? 'JE-?'
  await link.click()
  await expect(
    aisha.getByRole('heading', { level: 1, name: new RegExp(`^${number} · `) }),
  ).toBeVisible()
  await expect(aisha.getByText(/^Drafted by Aisha .+ · approved by .+/)).toBeVisible()
  await expect(aisha.getByText('Balanced', { exact: true })).toBeVisible()
  await checked(aisha)

  // Dark from the start, not only flipped.
  await aisha.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
  await openJournals(aisha, victoria.id)
  await expect(aisha.locator('html')).toHaveClass(/dark/)
  await newJournalButton(aisha).click()
  await typeInsurance(aisha, isPhone, 'Dark mode check')
  await checked(aisha)
  await testInfo.attach('journal-sheet-dark', {
    body: await aisha.screenshot(),
    contentType: 'image/png',
  })
})

test('every button on the sheet: lines, details, leaving, cancel request and discard', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { victoria } = fixture.views.companies
  const description = 'Every button journal'
  const aisha = await signIn('finance')
  await openJournals(aisha, victoria.id)

  // Close with nothing typed just closes; typed, it asks.
  await newJournalButton(aisha).click()
  await close(aisha)
  await newJournalButton(aisha).click()
  const sheet = journalSheet(aisha)
  await sheet.getByLabel('Description').fill(description)
  await aisha.keyboard.press('Escape')
  await aisha.getByRole('button', { name: 'Keep editing' }).click()
  await expect(sheet.getByLabel('Description')).toHaveValue(description)
  await aisha.goBack()
  await aisha.getByRole('button', { name: 'Discard changes' }).click()
  await expect(sheet).toBeHidden()

  await newJournalButton(aisha).click()
  // Send while off says why and sends nothing; Save names what each line needs.
  const sendButton = sheet.getByRole('button', { name: 'Send for approval' })
  await expect(sendButton).toHaveAttribute('aria-disabled', 'true')
  await expect(sendButton).toHaveAccessibleDescription('Add an account and amount on two lines.')
  await sheet.getByRole('button', { name: 'Save draft' }).click()
  await expect(sheet.getByText('Pick the account', { exact: true })).toBeVisible()
  await expect(sheet.getByText('Say what the journal is for', { exact: false })).toBeVisible()
  await checked(aisha)
  await typeInsurance(aisha, isPhone, description)

  // Add line, Enter in the last amount, Remove and Undo, then twice from the end.
  await sheet.getByRole('button', { name: 'Add line' }).click()
  await expect(accountBox(aisha, 3)).toBeFocused()
  await typeAmount(aisha, isPhone, 3, 'debit', '50000')
  await expect(sheet.getByText('Debits and credits differ by ₦50,000.00.').first()).toBeVisible()
  await expect(sendButton).toHaveAccessibleDescription('Debits and credits differ by ₦50,000.00.')
  await amountBox(aisha, isPhone, 3, 'debit').press('Enter')
  await expect(accountBox(aisha, 4)).toBeFocused()
  await removeLine(aisha, 3)
  await expect(sheet.getByRole('button', { name: 'Undo' })).toBeFocused()
  await checked(aisha)
  await sheet.getByRole('button', { name: 'Undo' }).click()
  await expect(amountBox(aisha, isPhone, 3, 'debit')).toHaveValue('50,000')
  await removeLine(aisha, 4)
  await expect(sheet.getByRole('button', { name: 'Undo' })).toBeFocused()
  await removeLine(aisha, 3)
  // Removing the last line twice running: focus must reach the new Undo, not drop to the page.
  await expect.soft(sheet.getByRole('button', { name: 'Undo' })).toBeFocused()
  await expect(sheet.getByText('Balanced', { exact: true })).toBeVisible()

  // Details: memo, project; due from related companies asks for the other company.
  await lineOf(aisha, 1).getByRole('button', { name: 'Details' }).click()
  await lineOf(aisha, 1).getByLabel('Memo (optional)').fill('Six months of cover')
  await lineOf(aisha, 1).getByLabel('Project (optional)').selectOption({ index: 1 })
  await expect(lineOf(aisha, 1).getByRole('button', { name: 'Details · 2' })).toBeVisible()
  await checked(aisha)
  await pickAccount(aisha, 1, '1710')
  const other = lineOf(aisha, 1).getByLabel('Company on the other side')
  await expect(other).toBeVisible()
  await sheet.getByRole('button', { name: 'Save draft' }).click()
  await expect(other).toBeFocused()
  await expect(lineOf(aisha, 1).getByText('Pick the other company for this line.')).toBeVisible()
  await checked(aisha)
  await pickAccount(aisha, 1, '1240')
  await lineOf(aisha, 1)
    .getByRole('button', { name: /^Details/ })
    .click()

  // A control account asks why.
  await pickAccount(aisha, 1, '2100')
  const reason = sheet.getByLabel('Why this journal posts to Trade payables')
  await sendButton.click({ force: true })
  await expect(reason).toBeFocused()
  await expect(reason).toHaveAccessibleDescription('Say why this journal posts to Trade payables.')
  await checked(aisha)
  await pickAccount(aisha, 1, '1240')

  await save(aisha)
  // Saved: closing no longer asks. The same draft comes back as saved.
  await close(aisha)
  await chip(aisha, /^Drafts · 1$/).click()
  await draftLink(aisha, description).click()
  await expect(amountBox(aisha, isPhone, 1, 'debit')).toHaveValue('1,250,000.00')

  // Changed after saving, it asks again.
  await sheet.getByLabel('Description').fill(`${description}, changed`)
  await sheet.getByRole('button', { name: 'Close' }).click()
  await aisha.getByRole('button', { name: 'Keep editing' }).click()

  // Send, then Cancel in the approval sheet keeps the draft open.
  await sendButton.click()
  const approval = aisha.getByRole('dialog', { name: 'Send for approval' })
  await approval.getByRole('button', { name: 'Cancel' }).click()
  await expect(approval).toBeHidden()
  await send(aisha)

  // Cancel request brings it back as a draft.
  await chip(aisha, /^Waiting for approval · 1$/).click()
  await draftLink(aisha, description).click()
  await sheet.getByRole('button', { name: 'Cancel request' }).click()
  const confirm = aisha.getByRole('alertdialog')
  if (await confirm.isVisible())
    await confirm
      .getByRole('button', { name: /^Cancel/ })
      .last()
      .click()
  await expect(
    sheet.getByText('The request was cancelled. Send it again when it’s ready.'),
  ).toBeVisible()
  await checked(aisha)

  // Discard: Cancel keeps it, then it goes.
  const discard = async () => {
    await sheet.getByRole('button', { name: 'More actions' }).click()
    await aisha.getByRole('menuitem', { name: 'Discard draft' }).click()
    return aisha.getByRole('alertdialog', { name: 'Discard this draft?' })
  }
  let dialog: Locator = await discard()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeVisible()
  dialog = await discard()
  await checked(aisha)
  await dialog.getByRole('button', { name: 'Discard draft' }).click()
  await expect(toastOf(aisha, 'Draft discarded')).toBeVisible()
  await expect(sheet).toBeHidden()
  await chip(aisha, /^Drafts · 0$/).click()
  await expect(aisha.getByText('No drafts. New journal starts one.')).toBeVisible()
  await checked(aisha)
  await chip(aisha, /^Waiting for approval · 0$/).click()
  await checked(aisha)

  // The empty state's own New journal opens the sheet; Back closes it.
  await chip(aisha, /^Drafts/).click()
  await aisha.getByRole('button', { name: 'New journal' }).last().click()
  await expect(sheet).toBeVisible()
  await aisha.goBack()
  await expect(sheet).toBeHidden()

  // Every other chip brings the posted list back.
  for (const name of [/^All/, /^Receipts/, /^Refunds/, /^Goods/, /^Opening/, /^Manual/]) {
    await chip(aisha, name).click()
    await expect(chip(aisha, name)).toHaveAttribute('aria-pressed', 'true')
  }
})

test('stale Reload, Try again, a refused discard and ⌘K New journal', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { victoria } = fixture.views.companies
  const description = 'Two tabs journal'
  const aisha = await signIn('finance')

  // ⌘K New journal, from another page: the sheet asks for the company under All companies.
  await aisha.goto('/finance')
  await command(aisha, 'New journal')
  const sheet = journalSheet(aisha)
  await expect(sheet).toBeVisible()
  await sheet.getByLabel('Company').selectOption({ label: victoria.name })
  await checked(aisha)
  await typeInsurance(aisha, isPhone, description)
  await save(aisha)
  const address = aisha.url()

  // A second tab changes it: the first is told, and Reload shows theirs.
  const second = await aisha.context().newPage()
  await second.setViewportSize(aisha.viewportSize() ?? { width: 1280, height: 720 })
  await second.goto(address)
  await journalSheet(second).getByLabel('Description').fill(`${description}, theirs`)
  await save(second)
  await sheet.getByLabel('Description').fill(`${description}, mine`)
  await sheet.getByRole('button', { name: 'Save draft' }).click()
  await expect(sheet.getByText(/^Someone changed this draft\./)).toBeVisible()
  await expect(sheet.getByLabel('Description')).toHaveValue(`${description}, mine`)
  await checked(aisha)
  await sheet.getByRole('button', { name: 'Reload' }).click()
  await expect(sheet.getByLabel('Description')).toHaveValue(`${description}, theirs`)
  await expect(sheet.getByText(/^Someone changed this draft\./)).toHaveCount(0)

  // The draft fails to load: Try again.
  let failing = true
  await second.route('**/rpc/accounting/journals/drafts/get', (route) =>
    failing
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"json":{"code":"INTERNAL_SERVER_ERROR","status":500,"message":"Server error"}}',
        })
      : route.continue(),
  )
  await second.goto(address)
  await expect(journalSheet(second).getByText(/^This journal couldn't load\./)).toBeVisible()
  await checked(second)
  failing = false
  await journalSheet(second).getByRole('button', { name: 'Try again' }).click()
  await expect(journalSheet(second).getByLabel('Description')).toHaveValue(`${description}, theirs`)

  // Sent from the other tab, then discarded here: the person must be told why it didn't happen.
  await send(second)
  await sheet.getByRole('button', { name: 'More actions' }).click()
  await aisha.getByRole('menuitem', { name: 'Discard draft' }).click()
  const confirm = aisha.getByRole('alertdialog', { name: 'Discard this draft?' })
  await confirm.getByRole('button', { name: 'Discard draft' }).click()
  await expect(async () => {
    const still = await confirm.isVisible()
    const said = still ? await confirm.textContent() : await sheet.textContent()
    expect(said).toContain('waiting for approval')
  }).toPass({ timeout: 8_000 })
})
