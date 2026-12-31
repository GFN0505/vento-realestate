import { card, expect, fits, openIntegrations, test, toast } from '../support/paystack'
import { buyerOf, paid, receiptOnSale, transfer, unmatchedLink } from '../support/paystack-money'
import {
  doneItem,
  lagosToday,
  openChecklist,
  openItem,
  openSettlements,
  settlementRow,
  settlementsChip,
  settlementsPanel,
  startedVictoria,
} from '../support/paystack-settlements'

// J-FIN-02 step 3 behind the scenes (Finance slice 13, decision 0092): Paystack pays out each
// day's payments less its fee. Read settlements now reads the fake's payout; one that adds up
// posts and clears Paystack clearing, and the card says so. One ₦2,000.00 short is posted at what
// Paystack paid, flagged in rose on the card and in the panel, and Mark explained clears only the
// card: Month locking keeps Paystack clearing open until a journal fixes it.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

/** The day's settlement, read from the panel's Read settlements now; waits for it to land. */
async function readNow(page: Parameters<typeof openSettlements>[0], company: string) {
  await openSettlements(page)
  await settlementsPanel(page).getByRole('button', { name: 'Read settlements now' }).click()
  await expect(toast(page, 'Asked Paystack for its settlements')).toBeVisible()
  await expect(async () => {
    await openIntegrations(page)
    await expect(card(page, company).getByText(/^Last settlement /)).toBeVisible({
      timeout: 2_000,
    })
  }).toPass({ timeout: 30_000 })
}

test('a settlement that adds up posts, clears Paystack clearing and says so on the card', async ({
  signIn,
  fixture,
  request,
}) => {
  const day = lagosToday()
  const money = startedVictoria(fixture)
  const adaeze = buyerOf(money, 'Adaeze Okonkwo')
  const victoria = fixture.entities.victoria
  const aisha = await signIn('finance')

  // A receipt for Adaeze and a transfer into an account no buyer has (the queue).
  await paid(request, money, transfer(adaeze, '2,479,167', { sender: 'ADAEZE OKONKWO' }))
  await receiptOnSale(aisha, adaeze.saleId, '₦2,479,167.00')
  await paid(request, money, transfer({ customerCode: 'CUS_000000000001' }, '150,000'))
  await expect(async () => {
    await aisha.goto('/finance/receipts')
    await expect(unmatchedLink(aisha, 1)).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })

  // Before any payout: Flagged is empty, and Read settlements now asks Paystack.
  await openSettlements(aisha)
  await expect(settlementsPanel(aisha).getByText('No settlement needs a look.')).toBeVisible()
  await fits(aisha, settlementsPanel(aisha))
  await aisha.keyboard.press('Escape')
  await readNow(aisha, victoria.name)

  // ₦2,629,167.00 less the fake's ₦2,000.00 fee on each payment.
  const line = card(aisha, victoria.name).getByText(/^Last settlement /)
  await expect(line).toHaveText(/^Last settlement \d{1,2} \w{3} · ₦2,625,167\.00 · adds up$/)
  await card(aisha, victoria.name).getByRole('button', { name: 'Show settlements' }).click()
  await expect(settlementsChip(aisha, 'All')).toHaveAttribute('aria-pressed', 'true')
  const row = settlementRow(aisha, day)
  await expect(row.getByText('Adds up', { exact: true })).toBeVisible()
  await expect(row).toContainText('2 payments')
  await expect(row.getByRole('button', { name: /^Mark explained/ })).toHaveCount(0)
  await fits(aisha, settlementsPanel(aisha))
  await row.getByRole('link', { name: /^Open JE-\d+$/ }).click()
  await expect(aisha).toHaveURL(/\/finance\/accounting\/journals\//)
  await expect(aisha.getByText(`Paystack settlement · ${day}`).first()).toBeVisible()

  // Month locking: clearing agrees with Paystack; the queued transfer is still open.
  await openChecklist(aisha, victoria)
  await expect(await doneItem(aisha, 'Paystack clearing')).toBeVisible()
  const open = openItem(aisha, 'Unmatched money in')
  await expect(open).toContainText('1 payment still in Unmatched money in · ₦150,000.00')
  await expect(open.getByRole('link', { name: 'Open Unmatched money in' })).toBeVisible()
  await fits(aisha)
})

test('a short settlement is flagged; Mark explained clears the card, not the checklist', async ({
  signIn,
  fixture,
  request,
}) => {
  const day = lagosToday()
  const money = startedVictoria(fixture, 'short2000')
  const adaeze = buyerOf(money, 'Adaeze Okonkwo')
  const victoria = fixture.entities.victoria
  const aisha = await signIn('finance')
  await paid(request, money, transfer(adaeze, '2,479,167', { sender: 'ADAEZE OKONKWO' }))
  await receiptOnSale(aisha, adaeze.saleId, '₦2,479,167.00')
  await readNow(aisha, victoria.name)

  // The rose line, with Show.
  const vg = card(aisha, victoria.name)
  await expect(
    vg.getByText(`Settlement on ${day} is ₦2,000.00 short of its payments. Check it in Paystack.`),
  ).toBeVisible()
  await vg.getByRole('button', { name: 'Show flagged settlements' }).click()
  await expect(settlementsChip(aisha, 'Flagged')).toHaveAttribute('aria-pressed', 'true')
  const row = settlementRow(aisha, day)
  await expect(row.getByText("Doesn't add up", { exact: true })).toBeVisible()
  await expect(row).toContainText('₦2,000.00 short of its payments')
  await fits(aisha, settlementsPanel(aisha))

  // Mark explained: the note's rule, then saved; Flagged leaves it out, All shows who and why.
  await row.getByRole('button', { name: `Mark explained: settlement on ${day}` }).click()
  const note = row.getByRole('textbox', { name: 'Note' })
  await note.fill('Hi')
  await row.getByRole('button', { name: 'Mark explained' }).click()
  await expect(row.getByText('Write at least 5 characters')).toBeVisible()
  await expect(note).toBeFocused()
  await note.fill('Paystack held ₦2,000 for a chargeback; ticket 4471.')
  await row.getByRole('button', { name: 'Mark explained' }).click()
  await expect(toast(aisha, 'Settlement marked explained')).toBeVisible()
  await expect(settlementsPanel(aisha).getByText('No settlement needs a look.')).toBeVisible()
  await settlementsChip(aisha, 'All').click()
  await expect(row.getByText('Explained', { exact: true })).toBeVisible()
  await expect(row).toContainText('Paystack held ₦2,000 for a chargeback; ticket 4471.')
  await expect(row.getByRole('button', { name: /^Mark explained/ })).toHaveCount(0)

  // The card no longer flags it.
  await openIntegrations(aisha)
  await expect(vg.getByText(/short of its payments\. Check it in Paystack\./)).toHaveCount(0)

  // Month locking still shows the ₦2,000.00 on Paystack clearing, with its way to the panel.
  await openChecklist(aisha, victoria)
  const clearing = openItem(aisha, 'Paystack clearing')
  await expect(clearing).toContainText(
    /^.*Paystack clearing is ₦2,000\.00 more than the payments Paystack still owes you at .+ · 1 settlement flagged/,
  )
  await clearing.getByRole('link', { name: 'Open Paystack settlements' }).click()
  await expect(settlementsPanel(aisha)).toBeVisible()
  await fits(aisha)
})
