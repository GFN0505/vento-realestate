import type { Page } from '@playwright/test'
import {
  chooseFile,
  closingOf,
  type FileLine,
  importFirst,
  importFromPreview,
  lineRow,
  lineSheet,
  notBuyerSheet,
  openImport,
  openTab,
  receiptElsewhere,
  type StatementWorld,
  saleOf,
  statementMenu,
  statementWorld,
  tab,
  wemaCsv,
} from '../support/e2e-statements'
import { checked } from '../support/manual-journal'
import { expect, test, toast } from '../support/paystack'

// J-FIN-03 (docs/journeys/05-finance.md; Finance slice 14, decision
// 0094): Aisha imports Wema ··6789's statement for today. The first import maps the bank's
// columns; the next file lays them on as last time, a file already in says so and opens its
// statement, and an overlapping file imports only its new line (then Undo import takes it out).
// Confirm all exact matches shows its progress; a Check line is linked to one of two receipts, a
// part payment is reviewed and receipted, an unknown payer is matched with Find buyer, another is
// left for later and then linked by Check again once its receipt is recorded elsewhere, and the
// SMS charge is recorded as a bank item, so the statement agrees with the bank. 1280 px and
// 375 px, axe in light and dark.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

/** Today's lines on Wema ··6789, for the world's money and sales. */
function todaysLines(world: StatementWorld): FileLine[] {
  const funke = saleOf(world, 'Funke Adeyemi')
  const yemi = saleOf(world, 'Yemi Alade')
  return [
    { narration: 'NIP/EMEKA OBI/A-02', reference: 'FT-EME-01', credit: '500000' },
    { narration: 'TRF FRM HALIMA SANI', credit: '250000' },
    { narration: 'TRF FRM HALIMA SANI PLOT A-05', credit: '250000' },
    {
      narration: `TRF FUNKE ADEYEMI ${funke.sub} DEPOSIT`,
      reference: 'FT-FUN-01',
      credit: funke.nextDue ?? '0',
    },
    { narration: `NIP/YEMI ALADE/${yemi.sub} PART`, reference: 'FT-YEM-01', credit: '10000000' },
    { narration: 'NIP/ADEBAYO T/PAYMENT', reference: 'FT-ADB-01', credit: '1500000' },
    { narration: 'TRF FRM OLUWASEUN ADEYINKA', credit: '3500000' },
    { narration: 'SMS ALERT CHARGES', reference: 'SMS2701', debit: '2350' },
  ]
}

/** The line's sheet, by its row's date button (the line's own name); `not` tells twins apart. */
async function openLine(page: Page, narration: string, not?: string) {
  const row = lineRow(page, narration)
  await (not ? row.filter({ hasNotText: not }) : row)
    .getByRole('button', { name: new RegExp(narration) })
    .click()
  await expect(lineSheet(page)).toBeVisible()
  return lineSheet(page)
}

/** Each step's file on the Upload step says the columns are as last time, then Check lines. */
async function importAsLast(page: Page, world: StatementWorld, name: string, csv: string) {
  await openImport(page, world)
  await chooseFile(page, name, csv)
  await expect(page.getByText('Columns as last time ·')).toBeVisible()
  await page.getByRole('button', { name: 'Check lines' }).click()
}

test('J-FIN-03: import, confirm the exact matches, match the rest and agree with the bank', async ({
  signIn,
  fixture,
}) => {
  const world = statementWorld(fixture, 'matching')
  const lines = todaysLines(world)
  const csv = wemaCsv(world.today, world.opening, lines)
  const closing = closingOf(world.opening, lines)
  const aisha = await signIn('finance')

  // 1–2. The first file: the bank's columns are matched by their headings, 8 lines go in.
  await importFirst(aisha, world, 'wema-statement.csv', csv)
  const statementUrl = aisha.url()
  await expect(aisha.getByText(/^Wema Bank ··6789 · .+ · 8 lines · imported/)).toBeVisible()
  await expect(aisha.getByText(/^Differs by ₦/)).toBeVisible()
  await expect(aisha.getByText(new RegExp(`bank ₦${closing.replace(/\./g, '\\.')}`))).toBeVisible()
  await expect(tab(aisha, 'Exact')).toHaveAccessibleName('Exact · 2')
  await expect(tab(aisha, 'Check')).toHaveAccessibleName('Check · 3')
  await expect(tab(aisha, 'Unmatched')).toHaveAccessibleName('Unmatched · 2')
  await expect(tab(aisha, 'Debits')).toHaveAccessibleName('Debits · 1')
  await expect(tab(aisha, 'Done')).toHaveAccessibleName('Done · 0')
  const emeka = world.receipts.emeka?.number ?? 'RCT-?'
  await expect(lineRow(aisha, 'NIP/EMEKA OBI/A-02')).toContainText(`Already recorded · ${emeka}`)
  const funke = saleOf(world, 'Funke Adeyemi')
  await expect(lineRow(aisha, funke.sub)).toContainText(`Exact · ${funke.sub}`)
  await checked(aisha)

  // 3. The same file again: the columns are as last time, nothing is new, and leaving doesn't ask.
  await importAsLast(aisha, world, 'wema-statement.csv', csv)
  await expect(aisha.getByText('All 8 lines are already imported.')).toBeVisible()
  await expect(aisha.getByRole('button', { name: /^Import \d+ lines?$/ })).toHaveCount(0)
  await aisha.getByRole('link', { name: 'Open statement' }).click()
  await expect(aisha.getByRole('alertdialog')).toHaveCount(0)
  await expect(aisha).toHaveURL(statementUrl)

  // An overlapping file: only its new line goes in, and Undo import takes that statement out.
  const more = [...lines, { narration: 'NIP/TOBI ADEWALE/SITE VISIT', credit: '20000' }]
  await importAsLast(
    aisha,
    world,
    'wema-statement-2.csv',
    wemaCsv(world.today, world.opening, more),
  )
  await expect(aisha.getByText('1 line · 8 lines already imported')).toBeVisible()
  await importFromPreview(aisha)
  await expect(aisha.getByText(/ · 1 line · imported /)).toBeVisible()
  await statementMenu(aisha, 'Undo import')
  await aisha.getByRole('alertdialog').getByRole('button', { name: 'Undo import' }).click()
  await expect(toast(aisha, 'Import undone')).toBeVisible()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Bank accounts' })).toBeVisible()
  await aisha.getByRole('link', { name: 'Open statement' }).first().click()
  await expect(aisha).toHaveURL(new RegExp(statementUrl.split('?')[0] ?? ''))

  // 4. Confirm all exact matches, with its progress while the server works.
  let release = () => {}
  const held = new Promise<void>((r) => {
    release = r
  })
  await aisha.route('**/rpc/statements/confirm', async (route) => {
    await held
    await route.continue()
  })
  await aisha.getByRole('button', { name: /^Confirm 2 exact matches · ₦/ }).click()
  await expect(aisha.getByRole('button', { name: /^Confirming 0 of 2…$/ })).toBeVisible()
  release()
  await expect(toast(aisha, '2 matched · 1 receipt issued and emailed')).toBeVisible()
  await aisha.unroute('**/rpc/statements/confirm')
  await expect(aisha.getByText('All exact matches confirmed.')).toBeVisible()
  await expect(tab(aisha, 'Done')).toHaveAccessibleName('Done · 2')

  // 5. Check: two of Halima's receipts fit each of two lines; each line is linked to one.
  await openTab(aisha, 'Check', 3)
  const [first, second] = [world.receipts.halima1?.number, world.receipts.halima2?.number]
  let sheet = await openLine(aisha, 'TRF FRM HALIMA SANI PLOT A-05')
  await expect(sheet.getByText(`${first} or ${second} could be this line.`)).toBeVisible()
  await sheet.getByRole('button', { name: `Link to ${second}` }).click()
  await expect(toast(aisha, `Linked to ${second}`)).toBeVisible()
  await expect(tab(aisha, 'Check')).toHaveAccessibleName('Check · 2')
  sheet = await openLine(aisha, 'TRF FRM HALIMA SANI', 'PLOT')
  await sheet.getByRole('button', { name: `Link to ${first}` }).click()
  await expect(toast(aisha, `Linked to ${first}`)).toBeVisible()

  // A part payment is looked at first: the allocation, then Match and issue receipt.
  const yemi = saleOf(world, 'Yemi Alade')
  sheet = await openLine(aisha, yemi.sub)
  await expect(sheet.getByText(`${yemi.sub}: the amount isn't what's due.`)).toBeVisible()
  await expect(sheet.getByText(/^Receipt dated /)).toBeVisible()
  await checked(aisha)
  await sheet.getByRole('button', { name: 'Match and issue receipt ₦10,000,000.00' }).click()
  await expect(toast(aisha, /^RCT-\d{4} issued to Yemi Alade/)).toBeVisible()
  await expect(tab(aisha, 'Check')).toHaveAccessibleName('Check · 0')

  // 6. Unmatched: Find buyer for an unknown payer, and one left for later with a note.
  await openTab(aisha, 'Unmatched', 2)
  await lineRow(aisha, 'NIP/ADEBAYO T/PAYMENT')
    .getByRole('button', { name: 'Find buyer', exact: true })
    .click()
  sheet = lineSheet(aisha)
  await sheet.getByLabel('Find buyer').fill('Adaeze')
  await sheet.getByRole('button', { name: /Adaeze Okonkwo/ }).click()
  await sheet.getByRole('button', { name: 'Match and issue receipt ₦1,500,000.00' }).click()
  await expect(toast(aisha, /^RCT-\d{4} issued to Adaeze Okonkwo/)).toBeVisible()
  sheet = await openLine(aisha, 'TRF FRM OLUWASEUN ADEYINKA')
  await sheet.getByRole('button', { name: 'Leave for later' }).click()
  await sheet.getByLabel('Note').fill('Asked Emeka whether this is his transfer.')
  await sheet.getByRole('button', { name: 'Save note' }).click()
  await expect(toast(aisha, 'Note saved. It stays in the queue.')).toBeVisible()
  await aisha.keyboard.press('Escape')
  await expect(lineSheet(aisha)).toBeHidden()
  await expect(lineRow(aisha, 'OLUWASEUN')).toContainText('Left for later · Asked Emeka')

  // 7. Its receipt is recorded elsewhere; Check again links it, and it's confirmed.
  const typed = receiptElsewhere(fixture, 'A-02', '3,500,000', 'FT-OA-01')
  await statementMenu(aisha, 'Check again')
  await expect(toast(aisha, 'Checked again · 1 line changed')).toBeVisible()
  await openTab(aisha, 'Exact', 1)
  await expect(lineRow(aisha, 'OLUWASEUN')).toContainText(`Already recorded · ${typed.number}`)
  await lineRow(aisha, 'OLUWASEUN').getByRole('button', { name: 'Confirm', exact: true }).click()
  await lineSheet(aisha)
    .getByRole('button', { name: `Link to ${typed.number}` })
    .click()
  await expect(toast(aisha, `Linked to ${typed.number}`)).toBeVisible()

  // 8. The SMS charge is a bank item; then the statement agrees with the bank.
  await openTab(aisha, 'Debits', 1)
  await lineRow(aisha, 'SMS ALERT CHARGES')
    .getByRole('button', { name: 'Record bank item', exact: true })
    .click()
  await notBuyerSheet(aisha).getByRole('button', { name: 'Record ₦2,350.00 bank charges' }).click()
  await expect(toast(aisha, /^Bank charges recorded · JE-\d{4}/)).toBeVisible()
  await expect(aisha.getByText('Agrees with the bank')).toBeVisible()
  await openTab(aisha, 'Done', 8)
  await expect(lineRow(aisha, 'SMS ALERT CHARGES')).toContainText(
    /Bank charges recorded as JE-\d{4} by Aisha Bello/,
  )
  await checked(aisha)
})
