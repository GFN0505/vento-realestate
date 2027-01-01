import type { Page } from '@playwright/test'
import {
  type FileLine,
  importFirst,
  lineRow,
  lineSheet,
  openTab,
  saleOf,
  statementWorld,
  wemaCsv,
} from '../support/e2e-statements'
import { checked } from '../support/manual-journal'
import { expect, fits, state, test, toast } from '../support/paystack'
import {
  asBuyer,
  buyerOf,
  connectVictoria,
  paid,
  paymentsCard,
  transfer,
} from '../support/paystack-money'
import { solidPng } from '../support/png'

// J-FIN-14 steps 5 and 9, and its suggestions (three ways to get paid B4): what the first spec
// (transfers-to-check) leaves out. A statement line and a waiting notice suggest each other;
// Paid twice? is raised by a real Paystack receipt after a bank receipt, shows on the sale's
// Payments card and in Home's sheet, and is marked checked (a second person is told someone got
// there first); a keyboard alone gets from the list to Record receipt and back; and the address
// survives a reload.

test.setTimeout(420_000)
test.use({ actionTimeout: 15_000 })

type Notice = { id: string; buyer: string; sale: string; amount: string; sentOn: string }
type World = { stale: Notice; fresh: Notice }

const dialog = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name })
const row = (page: Page, buyer: string) =>
  page
    .getByRole('table', { name: 'Transfers to check' })
    .or(page.getByRole('list', { name: 'Transfers to check' }))
    .getByRole('button', { name: new RegExp(buyer) })

test('J-FIN-14: a notice and a statement line suggest each other, and neither is one click', async ({
  signIn,
  fixture,
}) => {
  const statements = statementWorld(fixture, 'bare')
  const world = state(fixture, 'notices') as unknown as World
  const emeka = saleOf(statements, 'Emeka Obi')
  const lines: FileLine[] = [
    { narration: `NIP/EMEKA OBI/${emeka.sub}`, reference: 'FT-EME-77', credit: '750000' },
  ]
  const aisha = await signIn('finance')
  await importFirst(
    aisha,
    statements,
    'wema.csv',
    wemaCsv(statements.today, statements.opening, lines),
  )
  const statementUrl = aisha.url()

  // The notice says there is a line that may be it.
  await aisha.goto(
    `/finance/transfers-to-check?entity=${statements.victoria}&item=${world.fresh.id}`,
  )
  const notice = dialog(aisha, 'Emeka Obi')
  await expect(notice.getByRole('heading', { name: 'On an imported statement' })).toBeVisible()
  await expect(notice.getByText(/credit on .* into /)).toBeVisible()
  await fits(aisha, notice)
  await checked(aisha)
  await notice.getByRole('link', { name: 'Open line' }).click()
  await expect(aisha).toHaveURL(/\/finance\/unmatched\?.*line=/)

  // The line says the buyer told us, and Open transfer goes back to the notice.
  await aisha.goto(statementUrl)
  await openTab(aisha, 'Check')
  await lineRow(aisha, 'NIP/EMEKA OBI')
    .getByRole('button', { name: /NIP\/EMEKA OBI/ })
    .click()
  const line = lineSheet(aisha)
  const suggestion = line.getByRole('region', { name: 'A buyer told us about this' })
  await expect(suggestion).toContainText('Emeka says they sent ₦750,000.00')
  await fits(aisha, line)
  await checked(aisha)
  await suggestion.getByRole('link', { name: 'Open transfer' }).click()
  await expect(dialog(aisha, 'Emeka Obi')).toBeVisible()

  // Matching the line issues the receipt, and Emeka's transfer closes with it (decision 0097).
  await aisha.goto(statementUrl)
  await openTab(aisha, 'Check')
  await lineRow(aisha, 'NIP/EMEKA OBI')
    .getByRole('button', { name: /NIP\/EMEKA OBI/ })
    .click()
  await lineSheet(aisha)
    .getByRole('button', { name: /^(Match and issue receipt|Confirm) ₦750,000\.00$/ })
    .click()
  await expect(toast(aisha, /^RCT-\d{4} issued/)).toBeVisible()
  await aisha.goto(
    `/finance/transfers-to-check?entity=${statements.victoria}&item=${world.fresh.id}`,
  )
  const closed = dialog(aisha, 'Emeka Obi')
  await expect(closed.getByText('Received', { exact: true })).toBeVisible()
  await expect(closed.getByRole('button', { name: 'Not in the bank' })).toHaveCount(0)
})

test('J-FIN-14: Paid twice? is raised, shown on the sale and from Home, and marked checked', async ({
  signIn,
  fixture,
  request,
}) => {
  const statements = statementWorld(fixture, 'bare')
  const money = connectVictoria(fixture)
  // Two bank receipts, then the same money again through each buyer's own Paystack account.
  for (const [buyer, naira, shown] of [
    ['Yemi Alade', '410000', '410,000'],
    ['Funke Adeyemi', '420000', '420,000'],
    ['Adaeze Okonkwo', '430000', '430,000'],
  ] as const) {
    state(fixture, 'statement-receipt', saleOf(statements, buyer).unit, naira, `FT-${naira}`)
    await paid(request, money, transfer(buyerOf(money, buyer), shown))
  }
  const aisha = await signIn('finance')
  const other = await signIn('owner')
  const victoria = statements.victoria

  // The sale's Payments card: the flag, both payments, Mark checked.
  const yemi = saleOf(statements, 'Yemi Alade')
  const flag = aisha.getByRole('article', { name: /₦410,000\.00 · .* · Yemi Alade/ })
  // The webhook settles after it answers, so the card is read again until the check is there.
  await expect(async () => {
    await aisha.goto(`/sales/subscriptions/${yemi.id}`)
    await expect(flag).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  await expect(flag.getByText('Bank transfer')).toBeVisible()
  await expect(flag.getByText('Through Paystack')).toBeVisible()
  await expect(flag.getByRole('link', { name: /^RCT-/ })).toHaveCount(2)
  await fits(aisha)

  // Home → Check payments opens the sheet over Receipts; it survives a reload.
  await aisha.goto(`/?entity=${victoria}`)
  const item = aisha
    .getByRole('list', { name: 'Your queue' })
    .getByRole('listitem')
    .filter({ hasText: '3 sales may have been paid twice' })
  await item.getByRole('link').click()
  await expect(aisha).toHaveURL(/sheet=paid-twice/)
  const sheet = dialog(aisha, 'Sales that may have been paid twice')
  await expect(sheet.getByRole('article')).toHaveCount(3)
  await aisha.reload()
  await expect(sheet.getByRole('article')).toHaveCount(3)
  await fits(aisha, sheet)
  await checked(aisha)
  await other.goto(`/finance/receipts?entity=${victoria}&sheet=paid-twice`)
  const theirs = dialog(other, 'Sales that may have been paid twice')
  await expect(theirs.getByRole('article')).toHaveCount(3)

  // Each outcome.
  const of = (buyer: string) => sheet.getByRole('article', { name: new RegExp(buyer) })
  await of('Yemi Alade').getByRole('button', { name: 'Mark checked' }).click()
  await of('Yemi Alade').getByRole('button', { name: 'Cancel' }).click()
  await of('Yemi Alade').getByRole('button', { name: 'Mark checked' }).click()
  await of('Yemi Alade').getByRole('button', { name: 'Mark checked' }).click()
  await expect(of('Yemi Alade').getByText('Pick what you found')).toBeVisible()
  await of('Yemi Alade')
    .getByRole('radio', { name: /^The buyer paid twice/ })
    .check()
  await of('Yemi Alade').getByRole('button', { name: 'Mark checked' }).click()
  await expect(toast(aisha, 'Marked checked')).toBeVisible()
  await expect(of('Yemi Alade')).toBeHidden()

  await of('Funke Adeyemi').getByRole('button', { name: 'Mark checked' }).click()
  await of('Funke Adeyemi').getByRole('radio', { name: 'Something else (say what)' }).check()
  await of('Funke Adeyemi').getByRole('button', { name: 'Mark checked' }).click()
  await expect(of('Funke Adeyemi').getByText('Say what you found')).toBeVisible()
  await of('Funke Adeyemi').getByLabel('Note').fill('Two units, one narration')
  await of('Funke Adeyemi').getByRole('button', { name: 'Mark checked' }).click()
  await expect(of('Funke Adeyemi')).toBeHidden()

  await of('Adaeze Okonkwo').getByRole('button', { name: 'Mark checked' }).click()
  await of('Adaeze Okonkwo')
    .getByRole('radio', { name: /^One payment was recorded twice/ })
    .check()
  await expect(of('Adaeze Okonkwo').getByRole('link', { name: /^Reverse RCT-/ })).toHaveCount(2)
  await checked(aisha)
  await of('Adaeze Okonkwo')
    .getByRole('link', { name: /^Reverse RCT-/ })
    .last()
    .click()
  await expect(aisha).toHaveURL(/\/finance\/receipts\/[0-9a-f-]+.*sheet=reverse/)
  await expect(dialog(aisha, /Reverse/)).toBeVisible()
  await aisha.goto(`/finance/receipts?entity=${victoria}&sheet=paid-twice`)
  await of('Adaeze Okonkwo').getByRole('button', { name: 'Mark checked' }).click()
  await of('Adaeze Okonkwo')
    .getByRole('radio', { name: /^One payment was recorded twice/ })
    .check()
  await of('Adaeze Okonkwo').getByRole('button', { name: 'Mark checked' }).click()
  await expect(sheet.getByText('No sales to check.', { exact: false })).toBeVisible()
  await sheet.getByRole('button', { name: 'Close' }).first().click()
  await expect(aisha).not.toHaveURL(/sheet=paid-twice/)

  // The second person had the list open all along.
  const stale = theirs.getByRole('article', { name: /Yemi Alade/ })
  await stale.getByRole('button', { name: 'Mark checked' }).click()
  await stale.getByRole('radio', { name: /^The buyer paid twice/ }).check()
  await stale.getByRole('button', { name: 'Mark checked' }).click()
  // Their list reads again and nothing is left open; the words saying why must stay.
  await expect(theirs.getByRole('article')).toHaveCount(0)
  await expect(
    other.getByText('Someone has already checked this. Refresh to see what they found.'),
  ).toBeVisible()
})

test("J-FIN-14: the buyer's file downloads from the notice, and a card payment beside it is flagged", async ({
  signIn,
  fixture,
  request,
  browser,
}, testInfo) => {
  const money = connectVictoria(fixture)
  const funke = buyerOf(money, 'Funke Adeyemi')
  const aisha = await signIn('finance')
  await aisha.goto(`/sales/subscriptions/${funke.saleId}`)
  await paymentsCard(aisha).getByRole('button', { name: 'Copy payment link' }).click()
  await expect(toast(aisha, 'Payment link copied')).toBeVisible()
  const url = await aisha.evaluate(() => navigator.clipboard.readText())

  // Funke says she sent it, with her bank's receipt; then the same money arrives by Paystack.
  const buyer = await asBuyer(browser, url, { phone: testInfo.project.name === 'mobile' })
  await buyer.page.getByText("I've sent it", { exact: true }).first().click()
  await buyer.page.getByLabel('Amount you sent (₦)').fill('440000')
  await buyer.page.getByLabel("Your bank's receipt (optional)").setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: solidPng(600, 400, [30, 90, 60]),
  })
  await buyer.page.getByRole('button', { name: "Confirm I've sent it" }).click()
  await expect(buyer.page.getByText(/You told us about ₦440,000\.00/)).toBeVisible()
  await buyer.close()
  await paid(request, money, transfer(funke, '440,000'))

  const flag = aisha.getByRole('article', { name: /₦440,000\.00 · .* · Funke Adeyemi/ })
  await expect(async () => {
    await aisha.goto(`/sales/subscriptions/${funke.saleId}`)
    await expect(flag).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  await expect(flag.getByText('Buyer says')).toBeVisible()
  await expect(flag.getByRole('link', { name: /^RCT-/ })).toHaveCount(1)

  await aisha.goto(`/finance/transfers-to-check?entity=${fixture.entities.victoria.id}`)
  await row(aisha, 'Funke Adeyemi').click()
  const notice = dialog(aisha, 'Funke Adeyemi')
  const download = aisha.waitForEvent('download')
  await notice.getByRole('button', { name: 'Download' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.(png|jpe?g)$/)
  await expect(notice).toBeVisible()
  await fits(aisha, notice)
  await checked(aisha)
})

test('J-FIN-14: a notice not seen is recorded later, for another amount, and a second person is told', async ({
  signIn,
  fixture,
}) => {
  const world = state(fixture, 'notices') as unknown as World
  const aisha = await signIn('finance')
  const owner = await signIn('owner')
  const address = `/finance/transfers-to-check?entity=${fixture.entities.victoria.id}&item=${world.fresh.id}`
  const name = 'Emeka Obi'

  // Both open it; Aisha marks it not in the bank first.
  await owner.goto(address)
  const theirs = dialog(owner, name)
  await theirs.getByRole('button', { name: 'Not in the bank' }).click()
  await aisha.goto(address)
  const notice = dialog(aisha, name)
  await notice.getByRole('button', { name: 'Not in the bank' }).click()
  await notice.getByRole('radio', { name: "The date doesn't match" }).check()
  await notice.getByRole('button', { name: 'Mark not in the bank' }).click()
  await expect(notice).toBeHidden()
  await theirs.getByRole('radio', { name: 'Not in our account yet' }).check()
  await theirs.getByRole('button', { name: 'Mark not in the bank' }).click()
  // The sheet reads the notice again: it shows as not seen, with no second "Not in the bank".
  await expect(theirs.getByText(/The date doesn't match · by /)).toBeVisible()
  await expect(theirs.getByRole('button', { name: 'Not in the bank' })).toHaveCount(0)

  // It turns up, ₦1,000 short of what Emeka typed.
  await theirs.getByRole('button', { name: 'Record receipt' }).click()
  const record = dialog(owner, 'Record receipt')
  await expect(record.getByText('It was marked not in the bank.', { exact: false })).toBeVisible()
  await record.getByRole('checkbox', { name: /^I’ve seen ₦750,000\.00 in / }).check()
  await record.getByLabel('Amount').fill('749000')
  await expect(
    record.getByText('Emeka said ₦750,000.00. You’re recording ₦749,000.00.'),
  ).toBeVisible()
  await expect(record.getByRole('checkbox', { name: /^I’ve seen ₦749,000\.00 in / })).toBeVisible()
  const save = record.getByRole('button', { name: 'Record ₦749,000.00 receipt' })
  // Emeka has two sales; allocation is this sale's, so one press records it.
  await record.getByRole('checkbox', { name: /^I’ve seen ₦749,000\.00 in / }).check()
  await save.click()
  await expect(toast(owner, /^RCT-\d+ · ₦749,000\.00 recorded/)).toBeVisible()
  await expect(record).toBeHidden()
  await owner.getByRole('button', { name: 'Received', exact: true }).click()
  await expect(row(owner, 'Emeka Obi')).toBeVisible()
})

test('J-FIN-14: a keyboard alone goes from the list to Record receipt and back', async ({
  signIn,
  fixture,
}, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', 'a keyboard walk is a computer’s')
  const world = state(fixture, 'notices') as unknown as World
  const aisha = await signIn('finance')
  await aisha.goto(`/finance/transfers-to-check?entity=${fixture.entities.victoria.id}`)
  const first = row(aisha, world.stale.buyer)
  await expect(first).toBeVisible()

  await tabTo(aisha, first)
  await aisha.keyboard.press('Enter')
  const notice = dialog(aisha, 'Adaeze Okonkwo')
  await expect(notice).toBeVisible()
  await expect(aisha).toHaveURL(/item=/)
  await tabTo(aisha, notice.getByRole('button', { name: 'Record receipt' }))
  await aisha.keyboard.press('Enter')
  const record = dialog(aisha, 'Record receipt')
  await expect(record.getByRole('checkbox', { name: /^I’ve seen/ })).toBeVisible()
  // The address survives a reload: still Record receipt, filled from the notice.
  await aisha.reload()
  await expect(record.getByLabel('Amount')).toHaveValue(/500,000/)
  await tabTo(aisha, record.getByRole('checkbox', { name: /^I’ve seen/ }))
  await aisha.keyboard.press('Space')
  await expect(record.getByRole('checkbox', { name: /^I’ve seen/ })).toBeChecked()
  // Escape, after a tick only: back to the notice, not out of the list.
  await aisha.keyboard.press('Escape')
  const discard = aisha.getByRole('alertdialog')
  if (await discard.isVisible()) await discard.getByRole('button', { name: /Discard/ }).click()
  await expect(notice).toBeVisible()
  await tabTo(aisha, notice.getByRole('button', { name: 'Not in the bank' }))
  await aisha.keyboard.press('Enter')
  await tabTo(aisha, notice.getByRole('button', { name: 'Cancel' }))
  await aisha.keyboard.press('Enter')
  await expect(notice.getByRole('button', { name: 'Not in the bank' })).toBeFocused()
  await aisha.keyboard.press('Escape')
  await expect(notice).toBeHidden()
  await expect(first).toBeFocused()

  // URL state: the view survives a reload.
  await aisha.getByRole('button', { name: 'Not in the bank', exact: true }).click()
  await aisha.reload()
  await expect(aisha.getByRole('button', { name: 'Not in the bank', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(aisha.getByText('No transfers marked not in the bank.')).toBeVisible()
})

async function tabTo(page: Page, target: ReturnType<Page['getByRole']>) {
  for (let i = 0; i < 60; i += 1) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
}
