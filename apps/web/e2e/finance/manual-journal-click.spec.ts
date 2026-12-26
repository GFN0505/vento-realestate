import type { Locator } from '@playwright/test'
import { phone } from '../support/allocation-click'
import { command, entryRows, expect, test, toastOf } from '../support/ledger-views'
import {
  accountBox,
  amountBox,
  approve,
  checked,
  chip,
  close,
  draftLink,
  journalSheet,
  lineOf,
  newJournalButton,
  openJournals,
  openReverse,
  pickAccount,
  postJournal,
  removeLine,
  reverseSheet,
  save,
  send,
  typeAmount,
  typeInsurance,
} from '../support/manual-journal'

// J-FIN-11, the journal part, clicked through (Finance slice 5 PR 3; PR 4 adds Reverse journal):
// Aisha (Finance) starts a journal from Journals, uses every line action, saves, discards,
// sends, cancels and sends again; the owner approves and it posts as a JE she opens. Drafts and
// Waiting for approval chips, the leave guards, stale Reload, Try again and ⌘K New journal.
// PR 4: Reverse journal (every check, Back, Cancel, a refusal from another tab, cancel request,
// approval, both sentences) and Between companies (each link, the company filter, ⌘K).
// 1280 px and 375 px, axe in light and dark, no sideways scroll.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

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

const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())
const dayBefore = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}
const dayAfter = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

test('Reverse journal: every check, Back, a refusal from another tab, cancel, approve', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { victoria } = fixture.views.companies
  const description = 'Insurance posted twice'
  const aisha = await signIn('finance')
  const owner = await signIn('owner')
  const number = await postJournal(aisha, owner, isPhone, victoria.id, description, [
    { code: '1240', debit: '1250000' },
    { code: '1100-01' },
  ])
  await entryRows(aisha, isPhone)
    .filter({ hasText: description })
    .getByRole('link', { name: number })
    .first()
    .click()
  await expect(
    aisha.getByRole('heading', { level: 1, name: new RegExp(`^${number} · `) }),
  ).toBeVisible()
  const entryUrl = aisha.url()

  // ⋯ → Reverse journal; Back closes it and focus is the ⋯ again on Cancel.
  await openReverse(aisha)
  await expect(aisha).toHaveURL(/sheet=reverse/)
  const sheet = reverseSheet(aisha)
  await expect(sheet.getByText(/^Posts the same lines the other way round/)).toBeVisible()
  await expect(sheet.getByLabel('Date')).toHaveValue(today())
  if (!isPhone) await expect(sheet.getByLabel('Reason')).toBeFocused()
  await checked(aisha)
  await aisha.goBack()
  await expect(sheet).toBeHidden()
  await openReverse(aisha)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  await expect(aisha.getByRole('button', { name: 'Journal actions' })).toBeFocused()

  // The checks, each under its field.
  await openReverse(aisha)
  const sendButton = sheet.getByRole('button', { name: 'Send for approval' })
  await sendButton.click()
  await expect(sheet.getByLabel('Reason')).toBeFocused()
  await expect(sheet.getByText('Say why it is being reversed')).toBeVisible()
  await sheet.getByLabel('Reason').fill('Posted twice by mistake')
  await sheet.getByLabel('Date').fill(dayAfter(today()))
  await sendButton.click()
  await expect(sheet.getByLabel('Date')).toBeFocused()
  await expect(sheet.getByText('Pick today or an earlier day.')).toBeVisible()
  await sheet.getByLabel('Date').fill(dayBefore(today()))
  await sendButton.click()
  await expect(
    sheet.getByText(/^Date the reversal on or after .+, the journal's date\.$/),
  ).toBeVisible()
  await checked(aisha)
  await sheet.getByLabel('Date').fill(today())

  // The shared sheet: Why? starts with the reason; Cancel goes back with both kept.
  await sendButton.click()
  const approval = aisha.getByRole('dialog', { name: 'Send for approval' })
  await expect(approval.getByText(/^Needs approval by /)).toBeVisible()
  await expect(approval.getByLabel('Why?')).toHaveValue('Posted twice by mistake')
  await expect(approval.getByText(`${number} · ${description}`)).toBeVisible()
  await checked(aisha)
  await approval.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet.getByLabel('Reason')).toHaveValue('Posted twice by mistake')

  // Another tab asks first: this one is told in place, Send off.
  const second = await aisha.context().newPage()
  await second.setViewportSize(aisha.viewportSize() ?? { width: 1280, height: 720 })
  await second.goto(entryUrl)
  await openReverse(second)
  await reverseSheet(second).getByLabel('Reason').fill('From the other tab')
  await reverseSheet(second).getByRole('button', { name: 'Send for approval' }).click()
  await second
    .getByRole('dialog', { name: 'Send for approval' })
    .getByRole('button', { name: 'Send for approval' })
    .click()
  await expect(second.getByText(/^Reversal waiting for approval by /)).toBeVisible()
  await expect(second.getByRole('button', { name: 'Journal actions' })).toHaveCount(0)

  await sendButton.click()
  await approval.getByRole('button', { name: 'Send for approval' }).click()
  await expect(
    sheet.getByText(
      'A reversal of this journal is waiting for approval. Cancel that request first.',
    ),
  ).toBeVisible()
  await expect(sendButton).toBeDisabled()
  await checked(aisha)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  // The entry was read again: the waiting banner, no ⋯.
  const waiting = aisha.getByRole('region', { name: 'Approval' })
  await expect(waiting.getByText(/^Reversal waiting for approval by /)).toBeVisible()
  await expect(aisha.getByRole('button', { name: 'Journal actions' })).toHaveCount(0)
  await checked(aisha)

  // Cancel request: ⋯ comes back; send again from here, focus lands on the banner.
  await waiting.getByRole('button', { name: 'Cancel request' }).click()
  const confirm = aisha.getByRole('alertdialog')
  if (await confirm.isVisible())
    await confirm
      .getByRole('button', { name: /^Cancel/ })
      .last()
      .click()
  await expect(aisha.getByRole('button', { name: 'Journal actions' })).toBeVisible()
  await openReverse(aisha)
  await sheet.getByLabel('Reason').fill('Posted twice by mistake')
  await sendButton.click()
  await approval.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(aisha, /for approval/).first()).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(aisha.locator('#entry-reversal-waiting')).toBeFocused()
  await expect(aisha).not.toHaveURL(/sheet=reverse/)

  // The owner approves; both entries say so, each linking the other.
  await approve(owner, new RegExp(`Reverse ${number} · ${description}`), /^Approve reversal$/)
  await aisha.reload()
  const by = aisha.getByText(/^Reversed by JE-\d{4} on /)
  await expect(by).toBeVisible()
  await expect(aisha.getByRole('button', { name: 'Journal actions' })).toHaveCount(0)
  await checked(aisha)
  await by.getByRole('link', { name: /JE-\d{4}/ }).click()
  await expect(aisha.getByText(new RegExp(`^Reverses ${number} of `))).toBeVisible()
  // The mirror carries the reason it was reversed for.
  await expect(aisha.getByText('Reason: Posted twice by mistake')).toBeVisible()
  await expect(aisha.getByRole('button', { name: 'Journal actions' })).toHaveCount(0)
  await checked(aisha)
})

test("Between companies: a pair that can't compare yet, then agrees; links, filter and ⌘K", async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { victoria, lekki, parkview } = fixture.views.companies
  const aisha = await signIn('finance')
  const owner = await signIn('owner')

  // ⌘K: Go to Between companies, before anything is owed.
  await aisha.goto('/finance')
  await command(aisha, 'Go to Between companies')
  await expect(aisha.getByRole('heading', { level: 1, name: 'Between companies' })).toBeVisible()
  await expect(aisha.getByText("Each company's own books, not consolidated.")).toBeVisible()
  await expect(aisha.getByText(/^Nothing owed between companies yet\./)).toBeVisible()
  await expect(aisha.getByText(`${parkview.name}'s books haven't started.`)).toBeVisible()
  await checked(aisha)

  // Victoria Gardens lends to Lekki Pearl; Lekki's books haven't started, so they can't compare.
  await postJournal(aisha, owner, isPhone, victoria.id, 'Loan to Lekki Pearl', [
    { code: '1710', debit: '570000000', other: lekki.name },
    { code: '1100-01' },
  ])
  await aisha.goto('/finance/accounting/between-companies')
  const pairs = aisha.getByRole('list', { name: 'Pairs of companies' })
  await expect(pairs.getByText("Can't compare yet")).toBeVisible()
  await expect(pairs.getByText(`Can't compare until ${lekki.name}'s books start.`)).toBeVisible()
  await expect(
    pairs.getByRole('link', { name: `${victoria.name}: due from ${lekki.name} ₦570,000,000.00` }),
  ).toBeVisible()
  await expect(pairs.getByText('Books not started')).toBeVisible()
  await expect(aisha.getByText(`${lekki.name}'s books haven't started.`)).toBeVisible()
  await checked(aisha)

  // Lekki's opening balances are approved, and it records its side: they agree.
  await approve(owner, /^Post opening balances for Lekki/, /^Approve opening balances$/)
  await postJournal(aisha, owner, isPhone, lekki.id, 'Loan from Victoria Gardens', [
    { code: '1240', debit: '570000000' },
    { code: '2510', other: victoria.name },
  ])
  await aisha.goto('/finance/accounting/between-companies')
  await expect(pairs.getByText('Agrees', { exact: true })).toBeVisible()
  await expect(
    pairs.getByRole('link', { name: `${lekki.name}: due to ${victoria.name} ₦570,000,000.00` }),
  ).toBeVisible()
  await checked(aisha)
  await testInfo.attach('between-companies', {
    body: await aisha.screenshot(),
    contentType: 'image/png',
  })

  // Each side opens its own company's ledger for that account, up to the day.
  await pairs.getByRole('link', { name: new RegExp(`^${victoria.name}: due from`) }).click()
  await expect(aisha).toHaveURL(new RegExp(`/finance/accounting/ledger\\?.*entity=${victoria.id}`))
  await expect(aisha.getByText(/Due from related companies/).first()).toBeVisible()
  await aisha.goBack()
  await pairs.getByRole('link', { name: new RegExp(`^${lekki.name}: due to`) }).click()
  await expect(aisha).toHaveURL(new RegExp(`entity=${lekki.id}`))
  await expect(aisha.getByText(/Due to related companies/).first()).toBeVisible()
  await aisha.goBack()

  // As at before today: nothing yet. The top bar's company narrows it; Show all companies.
  await aisha.getByLabel('As at').fill('2000-01-01')
  await expect(aisha).toHaveURL(/asAt=2000-01-01/)
  await expect(aisha.getByText(/^Nothing owed between companies yet\./)).toBeVisible()
  await aisha.goto(`/finance/accounting/between-companies?entity=${parkview.id}`)
  await expect(aisha.getByText(`Pairs with ${parkview.name}`)).toBeVisible()
  await expect(pairs).toHaveCount(0)
  await expect(
    aisha.getByText(
      `Nothing owed between ${parkview.name} and the other companies as at this day.`,
    ),
  ).toBeVisible()
  await checked(aisha)
  await aisha.getByRole('button', { name: 'Show all companies' }).click()
  await expect(aisha).not.toHaveURL(/entity=/)
  await expect(pairs.getByText('Agrees', { exact: true })).toBeVisible()

  // The nav item, and dark from the start.
  await aisha.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
  // Phones reach the sections from Accounting's list; computers from the section card.
  await aisha.goto(isPhone ? '/finance/accounting' : '/finance/accounting/trial-balance')
  await aisha
    .getByRole('link', { name: /^Between companies/ })
    .first()
    .click()
  await expect(aisha.locator('html')).toHaveClass(/dark/)
  await expect(pairs.getByText('Agrees', { exact: true })).toBeVisible()
  await checked(aisha)
  await testInfo.attach('between-companies-dark', {
    body: await aisha.screenshot(),
    contentType: 'image/png',
  })
})
