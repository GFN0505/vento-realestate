import type { Page } from '@playwright/test'
import { expectAccessible } from '../support/allocation-click'
import {
  importFirst,
  lineRow,
  openTab,
  saleOf,
  statementWorld,
  wemaCsv,
} from '../support/e2e-statements'
import { allEmails, type Mail } from '../support/mailbox'
import { checked } from '../support/manual-journal'
import { atLagos, lagosDayPlus, phone } from '../support/overdue'
import {
  clipboard,
  expect,
  fits,
  type PaystackFixture,
  state,
  test,
  toast,
} from '../support/paystack'
import { asBuyer, buyerOf, connectVictoria } from '../support/paystack-money'
import { solidPng } from '../support/png'

// J-FIN-14 (docs/journeys/05-finance.md; decisions 0091, 0097), told as one story: Adaeze's new
// statement leads with Victoria Gardens' bank account, her payment reference and the amount to
// send, with the payment page's address; she opens it, copies, transfers and says "I've sent it"
// with her bank's receipt; Finance is emailed, finds it on Home, downloads the receipt and records
// it from the notice; Adaeze is emailed her receipt and her page no longer waits. Then two short
// branches: a reminder's link (bank first, a second transfer, a file added to a notice already
// told) and the bank statement route. Not in the bank and Paid twice? are the transfers-* specs'.
// Run at both sizes; axe in light and dark on each screen. The words, not the days, are fixed:
// every amount and date is read back from the screens.

const BANK_HEADING = /^Pay into (our|one of our) bank account/

test.setTimeout(420_000)
test.use({ actionTimeout: 15_000 })

const receiptPng = () => ({
  name: 'bank-receipt.png',
  mimeType: 'image/png',
  buffer: solidPng(600, 400, [30, 90, 60]),
})

const dialog = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name })
const queue = (page: Page) => page.getByRole('list', { name: 'Your queue' }).getByRole('listitem')
const noticeRow = (page: Page, buyer: string) =>
  page
    .getByRole('table', { name: 'Transfers to check' })
    .or(page.getByRole('list', { name: 'Transfers to check' }))
    .getByRole('button', { name: new RegExp(buyer) })

/** "29,750,000.00" as the page's Copy pastes it ("29750000.00"): digits, no floats. */
const digits = (money: string) => money.replace(/[^\d.]/g, '')
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The newest email to `to` that matches; buyers' addresses are shared by every fixture. */
async function emailTo(to: string, match: (m: Mail) => boolean): Promise<Mail> {
  let found: Mail | undefined
  await expect
    .poll(
      async () => {
        found = (await allEmails(to)).filter(match).at(-1)
        return found !== undefined
      },
      { message: `an email to ${to}`, timeout: 20_000 },
    )
    .toBe(true)
  return found as Mail
}

/** Axe and no sideways scroll on the public page, which follows the phone's own colour setting. */
async function checkedPublic(page: Page) {
  await fits(page)
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  await fits(page)
  await page.emulateMedia({ colorScheme: 'light' })
}

/** The fixture prints the organization's name; the shared type doesn't carry it. */
const organizationOf = (fixture: PaystackFixture) =>
  (fixture as PaystackFixture & { organizationName: string }).organizationName

/** The sale's statement as drawn now (the PDF holds glyph ids, so its words come from here). */
const statementWords = (fixture: PaystackFixture, saleId: string) =>
  (state(fixture, 'documents', saleId) as unknown as { statement: string }).statement

test('J-FIN-14: a buyer pays by bank transfer, says so, and Finance records the receipt', async ({
  signIn,
  fixture,
  browser,
}, testInfo) => {
  const organizationName = organizationOf(fixture)
  const money = connectVictoria(fixture)
  const adaeze = buyerOf(money, 'Adaeze Okonkwo')
  const victoria = fixture.entities.victoria
  const aisha = await signIn('finance')

  // Where it starts: her statement. Bank first, then her own Paystack account, then the link.
  await aisha.goto(`/sales/subscriptions/${adaeze.saleId}`)
  const download = aisha.waitForEvent('download')
  await aisha.getByRole('button', { name: 'Statement' }).click()
  await aisha.getByRole('menuitem', { name: 'Download PDF' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/)
  const words = statementWords(fixture, adaeze.saleId)
  const amount = /Amount to send: ₦([\d,]+\.\d\d)/.exec(words)?.[1] ?? ''
  const reference = /Payment reference: (SUB\d{4}[A-Z])\./.exec(words)?.[1] ?? ''
  const url = /Pay online: (https?:\/\/[^\s]+\/pay\/[A-Za-z0-9_-]+)/.exec(words)?.[1] ?? ''
  expect(amount, 'the statement says the amount to send').not.toBe('')
  expect(reference, 'the statement says the payment reference').not.toBe('')
  expect(url, 'the statement prints the payment page').not.toBe('')
  const inOrder = [
    'Amount to send:',
    '0123456789',
    'Or use your own account for payments',
    'Pay online:',
  ].map((w) => words.indexOf(w))
  expect(inOrder).toEqual([...inOrder].sort((a, b) => a - b))
  expect(inOrder[0]).toBeGreaterThan(-1)

  // 1. The page: the bank account first; the card only under Other ways to pay.
  const buyer = await asBuyer(browser, url, { phone: phone(testInfo) })
  const pay = buyer.page
  await expect(pay.getByRole('heading', { level: 1, name: `Pay ${victoria.name}` })).toBeVisible()
  // Victoria Gardens shows two accounts on letters, so the heading says "one of".
  await expect(pay.getByRole('heading', { level: 2, name: BANK_HEADING })).toBeVisible()
  await expect(pay.getByRole('heading', { level: 3, name: 'Wema Bank' })).toBeVisible()
  await expect(pay.getByText('0123456789', { exact: true })).toBeVisible()
  await expect(pay.getByText(reference, { exact: true })).toBeVisible()
  await expect(pay.getByText(`₦${amount}`, { exact: true }).last()).toBeVisible()
  await expect(
    pay.getByText('Put the reference in the narration, so we can find your payment.'),
  ).toBeVisible()
  await expect(
    pay.getByText('If your statement shows your own account number, you can pay into that too.'),
  ).toBeVisible()
  await expect(pay.getByText(/\b99\d{8}\b/)).toHaveCount(0)
  await expect(pay.getByLabel('Amount to pay (₦)')).toBeHidden()
  await expect(pay.getByRole('button', { name: /^Pay ₦/ })).toBeHidden()
  await pay.getByText('Other ways to pay').click()
  await expect(pay.getByRole('heading', { name: 'Pay by card' })).toBeVisible()
  await expect(pay.getByLabel('Amount to pay (₦)')).toBeVisible()
  await pay.getByText('Other ways to pay').click()
  await expect(pay.getByLabel('Amount to pay (₦)')).toBeHidden()

  await checkedPublic(pay)

  // Copy: what lands on the clipboard is what she pastes into her bank app.
  for (const [button, pasted] of [
    [/^Copy account number, wema bank/, '0123456789'],
    [/^Copy payment reference/, reference],
    [/^Copy amount/, digits(amount)],
  ] as const) {
    await pay.getByRole('button', { name: button }).click()
    await expect.poll(() => clipboard(pay)).toBe(pasted)
  }
  // While a button reads "Copied", its name says so too, with the bank it names.
  await expect(pay.getByRole('button', { name: /^Copied amount/ })).toBeVisible()
  await checkedPublic(pay)
  await expect(pay.getByText('Copied', { exact: true })).toHaveCount(0)

  // 2. I've sent it: filled with the amount to send and today; her reference and bank receipt.
  await pay.getByText("I've sent it", { exact: true }).click()
  await expect(pay.getByLabel('Amount you sent (₦)')).toHaveValue(amount)
  // The server draws today in Lagos; read it once so a run across midnight still agrees.
  const sentOn = await pay.getByLabel('Date you sent it').inputValue()
  expect([lagosDayPlus(0), lagosDayPlus(-1)]).toContain(sentOn)
  await pay.getByLabel('Bank reference (optional)').fill('FT-ADA-E2E')
  await pay.getByLabel("Your bank's receipt (optional)").setInputFiles(receiptPng())
  await checkedPublic(pay)
  await pay.getByRole('button', { name: "Confirm I've sent it" }).click()

  // 3. Thanked and waiting, never "paid"; the same press again changes nothing.
  const told = pay.getByRole('status').filter({ hasText: 'You told us about' })
  await expect(told).toContainText(
    `Thank you. We've told ${victoria.name}. They'll check their bank account and email your receipt.`,
  )
  await expect(told).toContainText(`Waiting for ${victoria.name} to check`)
  await expect(told).toContainText(`You told us about ₦${amount}`)
  await expect(told).toContainText('Receipt attached.')
  await expect(told).not.toContainText(/\bpaid\b/i)
  await checkedPublic(pay)
  await pay.getByText('Sent another transfer?').click()
  await pay.getByLabel('Amount you sent (₦)').fill(amount)
  await pay.getByLabel('Date you sent it').fill(sentOn)
  await Promise.all([
    pay.waitForResponse((r) => r.request().method() === 'POST' && /\/sent$/.test(r.url())),
    pay.getByRole('button', { name: "Confirm I've sent it" }).click(),
  ])
  await expect(told.getByRole('listitem')).toHaveCount(1)

  // 4. Finance: one email for the sale, and Home's queue.
  const sale = `SUB-${reference.slice(3, -1)}`
  const mail = await emailTo(fixture.members.finance.email, (m) =>
    m.subject.endsWith(`a transfer to check for ${sale}`),
  )
  expect(mail.text).toContain('/finance/transfers-to-check')
  await aisha.goto(`/?entity=${victoria.id}`)
  const item = queue(aisha).filter({ hasText: '1 transfer to check' })
  await expect(item).toBeVisible()
  await item.getByRole('link').click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Transfers to check' })).toBeVisible()
  await checked(aisha)

  await noticeRow(aisha, 'Adaeze Okonkwo').click()
  const notice = dialog(aisha, 'Adaeze Okonkwo')
  await expect(notice.getByText('Says they sent')).toBeVisible()
  await expect(notice.getByText(`₦${amount}`).first()).toBeVisible()
  await expect(notice.getByText('FT-ADA-E2E')).toBeVisible()
  await expect(notice.getByText('as the buyer typed it')).toBeVisible()
  await expect(notice.getByText('The bank details the buyer saw')).toBeVisible()
  await expect(notice.getByText('0123456789')).toBeVisible()
  await fits(aisha, notice)
  await checked(aisha)

  // 8. Her bank's receipt is downloaded, never opened inside the app.
  const file = aisha.waitForEvent('download')
  await notice.getByRole('button', { name: 'Download' }).click()
  expect((await file).suggestedFilename()).toMatch(/\.png$/)
  await expect(notice).toBeVisible()

  // 5. Record receipt from it: filled, with the seen-in-bank tick.
  await notice.getByRole('button', { name: 'Record receipt' }).click()
  const record = dialog(aisha, 'Record receipt')
  await expect(record.getByText(`Adaeze says they sent ₦${amount}`)).toBeVisible()
  await expect(record.getByLabel('Amount')).toHaveValue(amount)
  await expect(record.getByLabel('Received on')).toHaveValue(sentOn)
  await expect(record.getByRole('radio', { name: /^Bank transfer/ })).toBeChecked()
  await expect(record.getByLabel('Into account').locator('option:checked')).toContainText('Wema')
  await expect(record.getByLabel(/^Reference/)).toHaveValue('FT-ADA-E2E')
  await expect(record.getByText(/^Email the receipt to a.+@example\.com$/)).toBeVisible()
  await fits(aisha, record)
  await checked(aisha)
  await record
    .getByRole('checkbox', {
      name: new RegExp(`^I’ve seen ₦${escaped(amount)} in Wema Bank ··6789`),
    })
    .check()
  await record.getByRole('button', { name: `Record ₦${amount} receipt` }).click()
  const done = toast(aisha, new RegExp(`^RCT-\\d+ · ₦${escaped(amount)} recorded`))
  await expect(done).toBeVisible()
  const receipt = /RCT-\d+/.exec((await done.textContent()) ?? '')?.[0] ?? ''
  await expect(record).toBeHidden()

  await aisha.getByRole('button', { name: 'Received', exact: true }).click()
  await expect(noticeRow(aisha, 'Adaeze Okonkwo')).toBeVisible()
  await expect(aisha.getByText(new RegExp(`^${receipt} · by `))).toBeVisible()
  await aisha.goto(`/?entity=${victoria.id}`)
  await expect(aisha.getByRole('region', { name: 'Your queue' })).toContainText(
    'You’re clear for today.',
  )

  // Adaeze is emailed her receipt, and her page no longer waits on anyone.
  const sent = await emailTo('adaeze.okonkwo@example.com', (m) =>
    [organizationName, receipt].every((w) => JSON.stringify(m).includes(w)),
  )
  expect(sent.attachments?.length).toBeGreaterThan(0)
  await pay.goto(url)
  await expect(pay.getByRole('heading', { level: 2, name: BANK_HEADING })).toBeVisible()
  await expect(pay.getByText(`Waiting for ${victoria.name} to check`)).toHaveCount(0)
  await expect(pay.getByText(/You told us about/)).toHaveCount(0)
  await expect(pay.getByText("I've sent it", { exact: true })).toBeVisible()
  await buyer.close()
})

test("J-FIN-14: a reminder's link, a second transfer and the bank's receipt added later", async ({
  signIn,
  fixture,
  browser,
}, testInfo) => {
  const organizationName = organizationOf(fixture)
  const aisha = await signIn('finance')
  await atLagos(aisha, '10:00')
  await aisha.goto('/finance/buyers-who-owe')
  await aisha.getByRole('button', { name: 'Send reminder to Tunde Bakare' }).click()
  const sheet = dialog(aisha, 'Send reminder')
  await expect(sheet.getByRole('article', { name: 'Reminder to Tunde Bakare' })).toContainText(
    'Payment reference:',
  )
  await sheet.getByRole('button', { name: 'Send 1 reminder' }).click()
  await expect(toast(aisha, 'Reminder sent to Tunde Bakare')).toBeVisible()

  // The email: the bank account and the reference, with the payment page's link.
  const mail = await emailTo(
    'tunde.bakare@example.com',
    (m) =>
      m.text.includes('Payment reference:') &&
      m.text.includes('Or pay online:') &&
      JSON.stringify(m).includes(organizationName),
  )
  const line =
    /Pay ₦([\d,]+\.\d\d) to (.+?) (\d{10}) \(.+?\)\. Payment reference: (SUB\d{4}[A-Z])\./.exec(
      mail.text,
    )
  expect(line, 'the reminder says what to pay, where and with what reference').not.toBeNull()
  const [, amount = '', bank = '', number = '', reference = ''] = line ?? []
  const url = /Or pay online: (https?:\/\/[^\s]+\/pay\/[A-Za-z0-9_-]+)/.exec(mail.text)?.[1] ?? ''
  expect(url, 'the reminder prints the payment page').not.toBe('')

  const buyer = await asBuyer(browser, url, { phone: phone(testInfo) })
  const pay = buyer.page
  await expect(pay.getByRole('heading', { level: 2, name: BANK_HEADING })).toBeVisible()
  await expect(pay.getByText(bank, { exact: true })).toBeVisible()
  await expect(pay.getByText(number, { exact: true })).toBeVisible()
  await expect(pay.getByText(reference, { exact: true })).toBeVisible()
  await expect(pay.getByText(`₦${amount}`, { exact: true }).last()).toBeVisible()
  // Lekki Pearl has no Paystack: there is no card, folded or not.
  await expect(pay.getByText('Other ways to pay')).toHaveCount(0)

  // Her bank's daily limit: two parts are two notices; the second with no file yet.
  const told = pay.getByRole('status').filter({ hasText: 'You told us about' })
  // Each send waits for its round trip, and repeats keep the first send's day.
  let day = ''
  const send = async (value: string) => {
    await pay.getByLabel('Amount you sent (₦)').fill(value)
    if (day) await pay.getByLabel('Date you sent it').fill(day)
    else day = await pay.getByLabel('Date you sent it').inputValue()
    await Promise.all([
      pay.waitForResponse((r) => r.request().method() === 'POST' && /\/sent$/.test(r.url())),
      pay.getByRole('button', { name: "Confirm I've sent it" }).click(),
    ])
  }
  await pay.getByText("I've sent it", { exact: true }).click()
  await send('500000')
  await expect(told.getByRole('listitem')).toHaveCount(1)
  await expect(told).not.toContainText('Receipt attached.')
  await pay.getByText('Sent another transfer?').click()
  await send('250000')
  await expect(told.getByRole('listitem')).toHaveCount(2)

  // A file that isn't a photo or PDF whatever its name is refused under the field.
  await pay.getByText('Sent another transfer?').click()
  await pay.getByLabel("Your bank's receipt (optional)").setInputFiles({
    name: 'receipt.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('not a receipt'),
  })
  await send('500000')
  await expect(pay.getByRole('alert')).toHaveText(
    'Attach a photo (JPG or PNG) or a PDF of the receipt.',
  )
  // The same amount and day with a file adds it to that notice.
  await pay.getByLabel("Your bank's receipt (optional)").setInputFiles(receiptPng())
  await send('500000')
  await expect(told.getByRole('listitem')).toHaveCount(2)
  await expect(told.getByRole('listitem').filter({ hasText: '₦500,000.00' })).toContainText(
    'Receipt attached.',
  )
  await checkedPublic(pay)
  await buyer.close()

  const lekki = fixture.entities.lekki
  await aisha.goto(`/?entity=${lekki.id}`)
  await expect(queue(aisha).filter({ hasText: '2 transfers to check' })).toBeVisible()
  // The same door on Receipts.
  await aisha.goto(`/finance/receipts?entity=${lekki.id}`)
  await aisha.getByRole('link', { name: 'Transfers to check, 2 waiting' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Transfers to check' })).toBeVisible()
})

test('J-FIN-14: a statement line with the reference is Exact and closes the waiting notice', async ({
  signIn,
  fixture,
  browser,
}, testInfo) => {
  const world = statementWorld(fixture, 'bare')
  const adaeze = saleOf(world, 'Adaeze Okonkwo')
  const aisha = await signIn('finance')
  await aisha.goto(`/sales/subscriptions/${adaeze.id}`)
  await aisha
    .getByRole('region', { name: 'Payments' })
    .getByRole('button', { name: 'Copy payment link' })
    .click()
  await expect(toast(aisha, 'Payment link copied')).toBeVisible()

  const buyer = await asBuyer(browser, await clipboard(aisha), { phone: phone(testInfo) })
  const pay = buyer.page
  const reference = (await pay.getByText(/^SUB\d{4}[A-Z]$/).textContent()) ?? ''
  await pay.getByText("I've sent it", { exact: true }).click()
  const amount = await pay.getByLabel('Amount you sent (₦)').inputValue()
  await pay.getByRole('button', { name: "Confirm I've sent it" }).click()
  await expect(pay.getByText(`You told us about ₦${amount}`)).toBeVisible()
  await buyer.close()

  await importFirst(
    aisha,
    world,
    'wema.csv',
    wemaCsv(world.today, world.opening, [
      { narration: `NIP/ADAEZE OKONKWO/${reference}`, credit: digits(amount) },
    ]),
  )
  await openTab(aisha, 'Exact', 1)
  const line = lineRow(aisha, reference)
  await expect(line).toContainText(`Exact · ${adaeze.sub}`)
  await checked(aisha)
  await aisha.getByRole('button', { name: /^Confirm 1 exact match/ }).click()
  await expect(aisha.getByRole('button', { name: /^Confirm 1 exact match/ })).toHaveCount(0)
  await openTab(aisha, 'Done', 1)

  await aisha.goto(`/finance/transfers-to-check?entity=${world.victoria}`)
  await expect(aisha.getByText('No transfers to check.', { exact: false })).toBeVisible()
  await aisha.getByRole('button', { name: 'Received', exact: true }).click()
  await expect(noticeRow(aisha, 'Adaeze Okonkwo')).toBeVisible()
  await expect(aisha.getByText(/^RCT-\d+ · by /)).toBeVisible()
  await checked(aisha)
})

// J-FIN-02 step 1 as written: "Amount to send" · Wema Bank · "Payment reference: SUB0142G" and only
// then "Or use your own account for payments". A reference printed under the buyer's own Paystack
// account reads as belonging to it, not to the bank transfer.
test("J-FIN-02: a statement prints the payment reference with the bank account, before the buyer's own account", async ({
  fixture,
}) => {
  const money = connectVictoria(fixture)
  const words = statementWords(fixture, buyerOf(money, 'Adaeze Okonkwo').saleId)
  const reference = words.indexOf('Payment reference:')
  const own = words.indexOf('Or use your own account for payments')
  expect(reference).toBeGreaterThan(words.indexOf('0123456789'))
  expect(reference, 'the reference comes before the own account').toBeLessThan(own)
})
