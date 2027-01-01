import type { Page } from '@playwright/test'
import {
  type FileLine,
  importFirst,
  lineRow,
  notBuyerSheet,
  openTab,
  statementWorld,
  tab,
  wemaCsv,
} from '../support/e2e-statements'
import { entryRows } from '../support/ledger-views'
import {
  approve,
  checked,
  journalSheet,
  openJournals,
  openReverse,
  pickAccount,
  reverseSheet,
  send,
  chip as sourceChip,
} from '../support/manual-journal'
import { expect, state, test, toast } from '../support/paystack'
import { type Money, moneyKey, paid, transfer } from '../support/paystack-money'
import { openChecklist, openItem } from '../support/paystack-settlements'

// J-FIN-11 step 3 and J-FIN-02 step 4 (Finance slice 14, decision 0095): money on Wema ··6789's
// statement that isn't a buyer's. Interest, WHT the bank deducted and SMS charges are bank items
// that post at once. A vendor's refund is cleared with a journal whose bank line is fixed: it
// waits for the owner's approval, then the line is matched. A Paystack payment that wasn't a
// buyer's is cleared the same way (the suspense line fixed) and shows under Cleared. Reversing
// the refund's journal puts its line back to check, and Month locking's Bank statements item says
// the account differs. 1280 px and 375 px, axe in light and dark.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

const LINES: FileLine[] = [
  { narration: 'NIP/DANGOTE CEMENT PLC/REFUND INV 4471', reference: 'FT-DC-01', credit: '150000' },
  { narration: 'INTEREST CREDIT', reference: 'INT2701', credit: '812.40' },
  { narration: 'WHT ON INTEREST', reference: 'WHT2701', debit: '81.24' },
  { narration: 'SMS ALERT CHARGES', reference: 'SMS2701', debit: '2350' },
]
const REFUND = 'Dangote refund of invoice 4471'
const PAYSTACK = 'Director loan paid in by Paystack'

/** Not buyer money or Record bank item on a line, from its row. */
async function fromRow(page: Page, narration: string, button: string) {
  await lineRow(page, narration).getByRole('button', { name: button, exact: true }).click()
  await expect(notBuyerSheet(page)).toBeVisible()
  return notBuyerSheet(page)
}

/** Clear with a journal: the fixed line, then `code` on line 2 for the rest; sent. */
async function clearWith(page: Page, description: string, code: string) {
  await notBuyerSheet(page).getByRole('button', { name: 'Clear with a journal' }).click()
  const sheet = journalSheet(page)
  await expect(sheet.getByLabel(/^Line 1, fixed: /)).toBeVisible()
  await sheet.getByLabel('Description').fill(description)
  await pickAccount(page, 2, code)
  await expect(sheet.getByText('Balanced', { exact: true })).toBeVisible()
  // An account Vento Real Estate normally posts to asks why, for the approver.
  const why = sheet.getByRole('textbox', { name: /^Why this journal posts to / })
  if (await why.isVisible()) await why.fill(`${description}: the supplier paid it back.`)
  await send(page)
}

test('J-FIN-11 step 3: bank items post at once, journals clear the rest, and a reversal reopens', async ({
  signIn,
  fixture,
  request,
}, testInfo) => {
  const phone = testInfo.project.name === 'mobile'
  const world = statementWorld(fixture, 'bare')
  const key = moneyKey()
  const money = { ...state(fixture, 'connected', key), key } as Money
  await paid(request, money, transfer({ customerCode: 'CUS_000000000001' }, '75,000'))
  const aisha = await signIn('finance')
  const owner = await signIn('owner')
  await importFirst(aisha, world, 'wema-statement.csv', wemaCsv(world.today, world.opening, LINES))
  await expect(tab(aisha, 'Unmatched')).toHaveAccessibleName('Unmatched · 2')
  await expect(tab(aisha, 'Debits')).toHaveAccessibleName('Debits · 2')

  // 1. Interest on money in: the template says what it posts, and it posts at once.
  await openTab(aisha, 'Unmatched')
  let sheet = await fromRow(aisha, 'INTEREST CREDIT', 'Not buyer money')
  await expect(sheet.getByRole('radio', { name: /Interest received/ })).toBeChecked()
  await expect(
    sheet.getByText(/^Records ₦812\.40 interest received into Wema Bank ··6789 on /),
  ).toBeVisible()
  await checked(aisha)
  await sheet.getByRole('button', { name: 'Record ₦812.40 interest' }).click()
  await expect(toast(aisha, /^Interest received recorded · JE-\d{4}/)).toBeVisible()

  // 2. Money out: WHT starts on its own template from the narration; the SMS charge is charges.
  await openTab(aisha, 'Debits', 2)
  sheet = await fromRow(aisha, 'WHT ON INTEREST', 'Record bank item')
  await expect(sheet.getByRole('radio', { name: /WHT deducted by the bank/ })).toBeChecked()
  await sheet.getByRole('button', { name: 'Record ₦81.24 WHT' }).click()
  await expect(toast(aisha, /^WHT deducted by the bank recorded · JE-\d{4}/)).toBeVisible()
  sheet = await fromRow(aisha, 'SMS ALERT CHARGES', 'Record bank item')
  await sheet.getByRole('button', { name: 'Record ₦2,350.00 bank charges' }).click()
  await expect(toast(aisha, /^Bank charges recorded · JE-\d{4}/)).toBeVisible()
  await expect(tab(aisha, 'Debits')).toHaveAccessibleName('Debits · 0')

  // 3. A vendor's refund: Clear with a journal, the bank line fixed; it waits for the owner.
  await openTab(aisha, 'Unmatched', 1)
  await fromRow(aisha, 'DANGOTE', 'Not buyer money')
  await clearWith(aisha, REFUND, '2100')
  await expect(lineRow(aisha, 'DANGOTE')).toContainText(
    'Clearing journal by Aisha Bello, waiting for approval',
  )
  await approve(owner, new RegExp(`Post journal · ${REFUND}`), /^Approve .* journal$/)
  await aisha.reload()
  await openTab(aisha, 'Done', 4)
  await expect(lineRow(aisha, 'DANGOTE')).toContainText(/JE-\d{4}/)
  await expect(aisha.getByText('Agrees with the bank')).toBeVisible()

  // 4. J-FIN-02 step 4: a Paystack payment that wasn't a buyer's, cleared the same way.
  await expect(async () => {
    await aisha.goto(`/finance/unmatched?entity=${world.victoria}`)
    await expect(aisha.getByRole('button', { name: /₦75,000\.00/ }).first()).toBeVisible({
      timeout: 2_000,
    })
  }).toPass({ timeout: 30_000 })
  await aisha
    .getByRole('button', { name: /₦75,000\.00/ })
    .first()
    .click()
  await aisha.getByRole('button', { name: 'Not buyer money' }).filter({ visible: true }).click()
  await clearWith(aisha, PAYSTACK, '2430')
  await approve(owner, new RegExp(`Post journal · ${PAYSTACK}`), /^Approve .* journal$/)
  await aisha.goto(`/finance/unmatched?entity=${world.victoria}&status=cleared`)
  await expect(aisha.getByRole('button', { name: /₦75,000\.00/ }).first()).toBeVisible()
  await checked(aisha)

  // 5. The refund's journal is reversed (the owner approves): its line is back to check.
  await openJournals(aisha, world.victoria)
  await sourceChip(aisha, /^Manual · \d+/).click()
  await entryRows(aisha, phone).filter({ hasText: REFUND }).getByRole('link').first().click()
  await openReverse(aisha)
  await reverseSheet(aisha).getByLabel('Reason').fill('The refund was for another company')
  await reverseSheet(aisha).getByRole('button', { name: 'Send for approval' }).click()
  await aisha
    .getByRole('dialog', { name: 'Send for approval' })
    .getByRole('button', { name: 'Send for approval' })
    .click()
  await expect(aisha.getByText(/^Reversal waiting for approval by /)).toBeVisible()
  await approve(owner, /Reverse JE-\d{4}/, /^Approve reversal$/)
  await aisha.goto(`/finance/unmatched?entity=${world.victoria}&source=statement`)
  await expect(lineRow(aisha, 'DANGOTE')).toContainText(
    /JE-\d{4}, which cleared this line, was reversed\. Match it again\./,
  )
  // The refund is back off the books, so the statement no longer agrees with them.
  await aisha.goto(`/finance/bank-accounts?entity=${world.victoria}`)
  await aisha.getByRole('link', { name: 'Open statement' }).click()
  await expect(aisha.getByText('Differs by ₦150,000.00')).toBeVisible()
  await openChecklist(aisha, { id: world.victoria })
  await expect(openItem(aisha, 'Bank statements')).toBeVisible()
})
