import type { Page } from '@playwright/test'
import { approve, checked, chip, openJournals } from '../support/manual-journal'
import {
  checklist,
  companyCard,
  expect,
  latestEnded,
  lockButton,
  lockManySheet,
  lockMonth,
  lockSheet,
  monthHeading,
  openAllCompanies,
  openLocking,
  reopenButton,
  reopenSheet,
  sendSheet,
  test,
  toastOf,
} from '../support/period-lock'
import { openSubscription, recordSheetOf } from '../support/receipts'

// J-FIN-08 steps 1 and 3, the journey (Finance slice 6 plan §9): Aisha locks October and then
// November for Victoria Gardens; a receipt dated in November is refused with the lock words and
// what she typed kept; the delivery that posted after its month shows on its month; the waiting
// November journal expires when approved after the lock; Tunde reopens November by approval and
// the receipt records; then All companies locks the latest month for every company that can.
// On the period-lock world (e2e-period-lock.ts). 1280 px and 375 px, axe in light and dark.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

const REASON = 'Held cash is with compliance; due 5 Dec'
const LOCKED_WORDS = (company: string) =>
  `November 2026 is locked for ${company}. Date it in December or ask for November to be reopened.`

async function recordNovemberReceipt(page: Page) {
  await openSubscription(page, 'Adaeze Okonkwo')
  await page.getByRole('button', { name: 'Record receipt' }).click()
  const record = recordSheetOf(page)
  await record.getByLabel('Amount').fill('500000')
  await record.getByLabel('Received on').fill('2026-11-15')
  await record.getByLabel('Reference').fill('FT26319ADZ02')
  await record.getByRole('button', { name: /^Record ₦500,000\.00 receipt$/ }).click()
  return record
}

test('Aisha locks October and November, Tunde reopens November, and All companies locks the group', async ({
  signIn,
  fixture,
}) => {
  const { victoria, parkview, lekki, ikoyi } = fixture.companies
  const aisha = await signIn('finance')
  // Signed in once: a second two-step sign-in in the same 30 seconds reuses the code.
  const owner = await signIn('owner')

  await test.step('1. October has every item done, and locks without a reason', async () => {
    await openLocking(aisha, victoria)
    await expect(monthHeading(aisha, 'October 2026')).toBeVisible()
    await expect(aisha.getByText(/^(\d+) of \1 done$/)).toBeVisible()
    await checked(aisha)
    await lockMonth(aisha, 'October')
    await expect(toastOf(aisha, `October 2026 locked for ${victoria.name}`)).toBeVisible()
  })

  await test.step('2. November has the held cash open, and locks with a reason', async () => {
    await expect(monthHeading(aisha, 'November 2026')).toBeVisible()
    await expect(checklist(aisha)).toContainText('₦14,000,000.00')
    await lockButton(aisha, 'November').click()
    const sheet = lockSheet(aisha)
    await expect(sheet).toContainText(`Lock November 2026 for ${victoria.name}?`)
    await expect(sheet).toContainText('Nothing dated 1–30 Nov 2026 can be recorded after this.')
    await sheet.getByLabel(/^Reason to lock with \d+ open items$/).fill(REASON)
    await checked(aisha)
    await sheet.getByRole('button', { name: 'Lock November', exact: true }).click()
    await expect(sheet).toBeHidden()
    await expect(
      aisha.getByText(/^Locked through 30 Nov 2026 · locked .+ by Aisha Bello$/),
    ).toBeVisible()
    await checked(aisha)
  })

  await test.step('3. A receipt dated 15 Nov is refused under the date, the input kept', async () => {
    const record = await recordNovemberReceipt(aisha)
    await expect(record.getByText(LOCKED_WORDS(victoria.name))).toBeVisible()
    await expect(record.getByLabel('Amount')).toHaveValue(/500,?000/)
    await expect(record.getByLabel('Reference')).toHaveValue('FT26319ADZ02')
    await record.getByRole('button', { name: 'Cancel' }).click()
    await aisha.getByRole('button', { name: 'Discard' }).click()
  })

  await test.step('4. A delivery that posted after its locked month is noted on it', async () => {
    await openLocking(aisha, lekki)
    await expect(aisha.getByText('Received 30 Oct 2026 · posted 1 Nov 2026')).toBeVisible()
  })

  await test.step('5. The November journal approved after the lock expires with the words', async () => {
    await approve(owner, /Clear part of suspense/, /^Approve/)
    await openJournals(aisha, victoria.id)
    await chip(aisha, /^Drafts/).click()
    await expect(aisha.getByRole('main')).toContainText(
      `Out of date: ${LOCKED_WORDS(victoria.name)}`,
    )
  })

  await test.step('6. Tunde reopens November; the owner approves; the receipt records', async () => {
    const tunde = await signIn('tunde')
    await openLocking(tunde, victoria)
    await reopenButton(tunde).click()
    const sheet = reopenSheet(tunde)
    await expect(sheet.getByText(/^November 2026 reopens\./)).toBeVisible()
    await sheet.getByLabel('Reason').fill('Adaeze’s transfer of 15 Nov was missed')
    await sheet.getByRole('button', { name: 'Send for approval' }).click()
    await sendSheet(tunde).getByRole('button', { name: 'Send for approval' }).click()
    await expect(
      tunde.getByText(/^Reopening from November 2026 waiting for approval/),
    ).toBeVisible()

    await approve(owner, /Reopen November 2026/, /^Approve: Reopen from November 2026$/)
    await tunde.reload()
    await expect(tunde.getByText(/^Locked through 31 Oct 2026/)).toBeVisible()
    await checked(tunde)

    const record = await recordNovemberReceipt(aisha)
    await expect(toastOf(aisha, /RCT-\d{4} · .+ recorded/)).toBeVisible()
    await expect(record).toBeHidden()
  })

  await test.step('7. All companies → Lock the latest month locks each company; the result lists each', async () => {
    const latest = latestEnded()
    await openAllCompanies(aisha)
    await expect(companyCard(aisha, ikoyi)).toContainText("Its books haven't started.")
    await checked(aisha)
    await aisha
      .getByRole('main')
      .getByRole('button', { name: `Lock ${latest.month}`, exact: true })
      .click()
    const sheet = lockManySheet(aisha)
    await sheet.getByLabel(/^Reason to lock/).fill(REASON)
    await checked(aisha)
    await sheet.getByRole('button', { name: `Lock ${latest.month} for 3 companies` }).click()
    const notice = `${latest.label} locked for 3 companies`
    await expect(sheet.getByRole('heading', { name: notice })).toBeVisible()
    const results = sheet.getByRole('list', { name: 'What happened' }).getByRole('listitem')
    for (const c of [victoria, parkview, lekki])
      await expect(results.filter({ hasText: c.name })).toContainText('Locked')
    await expect(results.filter({ hasText: ikoyi.name })).toContainText('Won’t be locked')
    await checked(aisha)
    await sheet.getByRole('button', { name: 'Done' }).click()
    for (const c of [victoria, parkview, lekki])
      await expect(companyCard(aisha, c)).toContainText(`Locked through ${latest.day}`)
    await checked(aisha)
  })
})
