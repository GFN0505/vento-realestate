import type { Page } from '@playwright/test'
import { expectNoSidewaysScroll, phone } from '../support/allocation-click'
import { entryRows, expect, failing, test, toastOf } from '../support/ledger-views'
import {
  approve,
  checked,
  chip,
  close,
  draftLink,
  journalSheet,
  newJournalButton,
  openJournals,
  openReverse,
  postJournal,
  reverseSheet,
  send,
  typeInsurance,
} from '../support/manual-journal'

// Finance slice 5 PR 4, what manual-journal-click.spec.ts doesn't press: the Sent back and
// Cancelled badges on a draft (table and card), the reverse sheet's X and Escape, a link straight
// to it, See the request, focus after a refusal, Between companies' skeleton, Try again, a future
// day typed into As at, and a viewer who can see only one side of a pair.
// 1280 px and 375 px, axe in light and dark, no sideways scroll.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

const COMMENT =
  'Use 1250 Prepaid insurance instead, and attach the broker schedule: POL/2026/000000000000123456789.'

async function reject(approver: Page, description: string) {
  await approver.goto('/approvals')
  await approver
    .getByRole('link', { name: new RegExp(`Post journal · ${description}`) })
    .first()
    .click()
  await approver.getByRole('button', { name: 'Reject' }).click()
  await approver.getByLabel(/^Comment/).fill(COMMENT)
  await approver.getByRole('button', { name: 'Reject' }).click()
  await expect(toastOf(approver, /rejected/i)).toBeVisible()
}

test('a draft that came back says so: Cancelled, then Sent back with the comment', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { victoria } = fixture.views.companies
  const description = 'Came back journal'
  const aisha = await signIn('finance')
  const owner = await signIn('owner')
  await openJournals(aisha, victoria.id)
  await newJournalButton(aisha).click()
  await typeInsurance(aisha, isPhone, description)
  await send(aisha)

  await chip(aisha, /^Waiting for approval · 1$/).click()
  await draftLink(aisha, description).click()
  await journalSheet(aisha).getByRole('button', { name: 'Cancel request' }).click()
  await expect(journalSheet(aisha).getByText(/^The request was cancelled\./)).toBeVisible()
  await close(aisha)
  await chip(aisha, /^Drafts · 1$/).click()
  const main = aisha.getByRole('main')
  await expect(main.getByText('Cancelled', { exact: true })).toBeVisible()
  await expect(main.getByText(/^Request cancelled by Aisha/)).toBeVisible()
  await checked(aisha)

  await draftLink(aisha, description).click()
  await send(aisha)
  await reject(owner, description)
  await openJournals(aisha, victoria.id)
  await chip(aisha, /^Drafts · 1$/).click()
  await expect(main.getByText('Sent back', { exact: true })).toBeVisible()
  await expect(main.getByText(/^Sent back by .+: Use 1250/)).toBeVisible()
  await expect(main.getByText('Cancelled', { exact: true })).toHaveCount(0)
  await checked(aisha)
  await testInfo.attach('draft-sent-back', {
    body: await aisha.screenshot(),
    contentType: 'image/png',
  })
  await draftLink(aisha, description).click()
  await expect(
    journalSheet(aisha)
      .getByText(/Use 1250 Prepaid insurance/)
      .first(),
  ).toBeVisible()
  await checked(aisha)
})

test('the reverse sheet: a link to it, X, Escape, See the request, focus after a refusal', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { victoria } = fixture.views.companies
  const description = 'Reverse door journal'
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
  const menu = aisha.getByRole('button', { name: 'Journal actions' })
  await expect(menu).toBeVisible()
  const entryUrl = aisha.url()
  const sheet = reverseSheet(aisha)

  // ⋯ opens and Escape leaves the menu without opening anything.
  await menu.click()
  await expect(aisha.getByRole('menuitem', { name: 'Reverse journal' })).toBeVisible()
  await checked(aisha)
  await aisha.getByRole('menu').press('Escape')
  await expect(aisha.getByRole('menu')).toHaveCount(0)
  await expect(menu).toBeFocused()
  await expect(sheet).toHaveCount(0)

  await openReverse(aisha)
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toBeHidden()
  await expect.soft(menu, 'focus after the X').toBeFocused()
  await openReverse(aisha)
  await aisha.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect.soft(menu, 'focus after Escape').toBeFocused()
  await expect(aisha).not.toHaveURL(/sheet=/)

  // A link straight to the sheet, then Cancel: the sheet goes, the entry stays.
  await aisha.goto(`${entryUrl}${entryUrl.includes('?') ? '&' : '?'}sheet=reverse`)
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  await expect(aisha).not.toHaveURL(/sheet=/)
  await expect(aisha.getByRole('heading', { level: 1 })).toContainText(number)

  // Another tab asks first; after Cancel on the refusal, focus must still be somewhere.
  await openReverse(aisha)
  await sheet.getByLabel('Reason').fill('Posted to the wrong month')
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
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await aisha
    .getByRole('dialog', { name: 'Send for approval' })
    .getByRole('button', { name: 'Send for approval' })
    .click()
  await expect(sheet.getByText(/^A reversal of this journal is waiting/)).toBeVisible()
  await expect(menu).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  await expect
    .soft(async () => {
      expect(await aisha.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
    })
    .toPass({ timeout: 4_000 })

  await aisha.getByRole('link', { name: 'See the request' }).click()
  await expect(aisha).toHaveURL(/\/approvals\?/)
  await expect(aisha.getByText(new RegExp(`Reverse ${number}`)).first()).toBeVisible()
  await aisha.goBack()
  await expect(aisha.getByText(/^Reversal waiting for approval by /)).toBeVisible()
  await checked(aisha)

  // The owner sees it waiting but has nothing to cancel; after approval no ⋯ comes back.
  await owner.goto(entryUrl)
  await expect(owner.getByText(/^Reversal waiting for approval by /)).toBeVisible()
  await expect(owner.getByRole('button', { name: 'Cancel request' })).toHaveCount(0)
  await checked(owner)
  await approve(owner, new RegExp(`Reverse ${number}`), /^Approve reversal$/)
  await owner.goto(`${entryUrl}${entryUrl.includes('?') ? '&' : '?'}sheet=reverse`)
  await expect(owner.getByText(/^Reversed by JE-\d{4} on /)).toBeVisible()
  await expect(reverseSheet(owner)).toHaveCount(0)
})

test('Between companies: skeleton, Try again, a future day, and one side of a pair', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { victoria, lekki } = fixture.views.companies
  const aisha = await signIn('finance')
  const owner = await signIn('owner')
  const PAGE = '/finance/accounting/between-companies'

  await postJournal(aisha, owner, isPhone, victoria.id, 'Loan to Lekki Pearl', [
    { code: '1710', debit: '570000000', other: lekki.name },
    { code: '1100-01' },
  ])

  // Held: the skeleton, never "nothing owed".
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await aisha.route('**/rpc/accounting/betweenCompanies/get', async (route) => {
    await held
    await route.fallback()
  })
  await aisha.goto(PAGE)
  await expect(aisha.getByRole('heading', { level: 1, name: 'Between companies' })).toBeVisible()
  await expect(aisha.getByText(/^Nothing owed/)).toHaveCount(0)
  // Not checked(): its wait for animations never ends over a pulsing skeleton.
  await expectNoSidewaysScroll(aisha)
  release()
  const pairs = aisha.getByRole('list', { name: 'Pairs of companies' })
  await expect(pairs.getByText("Can't compare yet")).toBeVisible()
  await aisha.unroute('**/rpc/accounting/betweenCompanies/get')

  const recover = await failing(aisha, 'accounting/betweenCompanies/get')
  await aisha.reload()
  await expect(aisha.getByText(/^Between companies couldn't load\./)).toBeVisible()
  await checked(aisha)
  recover()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  await expect(pairs.getByText("Can't compare yet")).toBeVisible()

  // A day typed past today must not sit over today's figures with nothing said.
  const asAt = aisha.getByLabel('As at')
  await asAt.fill('2099-01-01')
  await expect
    .soft(async () => {
      const value = await asAt.inputValue()
      const said = await aisha.locator('[id$="-as-at-error"]').textContent()
      expect({ value, said }).not.toEqual({ value: '2099-01-01', said: '' })
    })
    .toPass({ timeout: 4_000 })
  await asAt.fill('1899-12-31')
  await expect(aisha.locator('[id$="-as-at-error"]')).not.toBeEmpty()
  await checked(aisha)

  // Bisi can see Victoria only: the pair is counted, neither side's figure shown.
  const bisi = await signIn('limitedFinance')
  await bisi.goto(PAGE)
  await expect(bisi.getByText('1 pair involves a company outside your access.')).toBeVisible()
  await expect(bisi.getByText(/570,000,000/)).toHaveCount(0)
  await expect(bisi.getByText(lekki.name)).toHaveCount(0)
  await checked(bisi)
  await testInfo.attach('between-hidden-pair', {
    body: await bisi.screenshot(),
    contentType: 'image/png',
  })
  // Nothing she can see is owed, said of what she can see (not of the whole group).
  await expect(bisi.getByText('Nothing owed between the companies you can see.')).toBeVisible()
})
