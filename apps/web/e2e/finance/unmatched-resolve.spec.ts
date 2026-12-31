import type { Page } from '@playwright/test'
import { expect, fits, state, test, toast } from '../support/paystack'
import { buyerOf, paid, receiptOnSale, transfer, unmatchedLink } from '../support/paystack-money'
import {
  doneItem,
  lagosToday,
  openChecklist,
  openItem,
  startedVictoria,
} from '../support/paystack-settlements'

// J-FIN-02 step 4 (Finance slice 13, decision 0093): money Paystack confirmed but Vento Real
// Estate couldn't place waits in Unmatched money in. Finance finds the buyer, checks where the
// money goes and taps Match and issue receipt: an ordinary receipt, matched by them, and the row
// moves under Matched. Leave for later keeps one in the queue with a note; dollars are closed as
// refunded in Paystack. Reversing a Paystack receipt for the wrong sale puts the money back in the
// queue. Each step on a computer and at 375 px, and the page in dark mode.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

/** The payment's details: beside the list from 1280 px, in a sheet below. */
const details = (page: Page, title: string) =>
  page.getByRole('region', { name: title }).or(page.getByRole('dialog', { name: title }))

const wideOf = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1280

async function openQueue(page: Page, n: number) {
  await expect(async () => {
    await page.goto('/finance/receipts')
    await expect(unmatchedLink(page, n)).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await unmatchedLink(page, n).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Unmatched money in' })).toBeVisible()
}

/** A payment in the list, by its amount (not the panel's Match and issue receipt ₦…). */
const payment = (page: Page, amount: RegExp) =>
  page.getByRole('button', { name: amount }).filter({ hasNotText: 'Match and issue receipt' })

/** Aisha asks to reverse `rct` for the wrong sale; Olumide approves it from his inbox. */
async function reverseForWrongSale(
  aisha: Page,
  signIn: (role: 'owner') => Promise<Page>,
  rct: string,
  amount: string,
) {
  await aisha.goto(`/finance/receipts?q=${rct}`)
  await aisha.getByRole('link', { name: rct }).first().click()
  await aisha.getByRole('button', { name: `More actions for ${rct}` }).click()
  await aisha.getByRole('menuitem', { name: 'Reverse receipt' }).click()
  const sheet = aisha.getByRole('dialog', { name: `Reverse ${rct}?` })
  await sheet.getByLabel('Reason').selectOption('wrong_subscription')
  await sheet.getByLabel('Why?').fill('The buyer meant this for her other unit.')
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toast(aisha, /^Sent to .+ for approval/)).toBeVisible()
  const owner = await signIn('owner')
  await owner.goto('/approvals')
  await owner
    .getByRole('link', { name: new RegExp(rct) })
    .first()
    .click()
  // The reversal's own label (approvals catalog `finance.receipt.reverse`; whole naira drop .00).
  await owner.getByRole('button', { name: `Approve reversal of ${amount}`, exact: true }).click()
  await expect(owner.getByText('Approved', { exact: true }).first()).toBeVisible()
}

const chip = (page: Page, name: 'Open' | 'Matched' | 'Closed') =>
  page.getByRole('group', { name: 'Show payments' }).getByRole('button', { name, exact: true })

test('match a payment to a sale, leave one for later and close foreign money', async ({
  signIn,
  fixture,
  request,
}) => {
  const today = lagosToday()
  const money = startedVictoria(fixture)
  const victoria = fixture.entities.victoria
  const page = await signIn('finance')
  const wide = wideOf(page)
  const stranger = { customerCode: 'CUS_000000000001' }
  await paid(request, money, transfer(stranger, '2,479,167', { sender: 'ADAEZE OKONKWO' }))
  await paid(request, money, transfer(stranger, '150,000', { narration: 'Plot 9' }))
  state(fixture, 'foreign', '50000')
  await openQueue(page, 3)
  await fits(page)

  // 1. Find buyer starts from the payer's name; the allocation; Match and issue receipt.
  await payment(page, /₦2,479,167\.00/).click()
  const item = details(page, `₦2,479,167.00 · ${today}`)
  const find = item.getByRole('searchbox', { name: 'Find buyer' })
  // Paystack named no buyer or payer for an account it doesn't know: the box starts empty.
  await expect(find).toHaveValue('')
  const issue = item.getByRole('button', { name: 'Match and issue receipt ₦2,479,167.00' })
  await expect(issue).toBeDisabled()
  await find.fill('Adaeze')
  await item
    .getByRole('list', { name: 'Subscriptions found' })
    .getByRole('button', { name: /Adaeze Okonkwo/ })
    .click()
  await expect(
    item.getByText(/^Moves ₦2,479,167\.00 from suspense to Adaeze Okonkwo's money held · dated /),
  ).toBeVisible()
  await fits(page, wide ? undefined : item)
  await issue.click()
  const issued = toast(page, /^RCT-\d{4} issued to Adaeze Okonkwo · emailed to \S+@\S+/)
  await expect(issued).toBeVisible()
  await expect(issued.getByRole('button', { name: 'Open receipt' })).toBeVisible()
  const rct = ((await issued.textContent()) ?? '').match(/RCT-\d{4}/)?.[0] ?? ''
  expect(rct).not.toBe('')
  await expect(payment(page, /₦2,479,167\.00/)).toHaveCount(0)
  // On a phone the sheet moves on to the next payment; Escape goes back to the list.
  if (!wide) await page.keyboard.press('Escape')

  // 2. Matched: the row with its receipt, which says who matched it.
  await chip(page, 'Matched').click()
  await expect(page).toHaveURL(/status=resolved/)
  await payment(page, /₦2,479,167\.00/).click()
  const matched = details(page, `₦2,479,167.00 · ${today}`)
  await expect(matched.getByText(new RegExp(`^Matched by .+ · ${today} · ${rct}$`))).toBeVisible()
  await matched.getByRole('link', { name: rct }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(rct)
  await expect(page.getByText(/Matched from Unmatched money in by /)).toBeVisible()
  await page.goBack()
  if (!wide) await page.keyboard.press('Escape')

  // 3. Leave for later: a note, and it stays open.
  await chip(page, 'Open').click()
  await payment(page, /₦150,000\.00/).click()
  const later = details(page, `₦150,000.00 · ${today}`)
  await later.getByRole('button', { name: 'Leave for later' }).click()
  await later.getByRole('textbox', { name: 'Note' }).fill('Asked Wema for the sender’s account.')
  await later.getByRole('button', { name: 'Save note' }).click()
  await expect(toast(page, 'Note saved. It stays in the queue.')).toBeVisible()
  await expect(later.getByText(new RegExp(`^Left for later by .+ · ${today}`))).toBeVisible()
  await expect(later.getByText('Asked Wema for the sender’s account.')).toBeVisible()
  if (!wide) await page.keyboard.press('Escape')

  // 4. Dollars: no match panel; closed as refunded in Paystack with a note.
  await payment(page, /\$500\.00/).click()
  const usd = details(page, `$500.00 · ${today}`)
  await expect(usd.getByText('Not in naira', { exact: true }).first()).toBeVisible()
  await expect(usd.getByRole('searchbox', { name: 'Find buyer' })).toHaveCount(0)
  await usd.getByRole('button', { name: 'Close · refunded in Paystack' }).click()
  await usd.getByRole('textbox', { name: 'Note' }).fill('Refunded in Paystack on request.')
  await usd.getByRole('button', { name: 'Close payment' }).click()
  await expect(toast(page, 'Closed as refunded in Paystack')).toBeVisible()
  if (!wide) await page.keyboard.press('Escape')
  await chip(page, 'Closed').click()
  await expect(payment(page, /\$500\.00/)).toBeVisible()

  // 5. Month locking: the one left for later is still open.
  await openChecklist(page, victoria)
  await expect(openItem(page, 'Unmatched money in')).toContainText(
    '1 payment still in Unmatched money in · ₦150,000.00',
  )

  // 6. Dark: the queue's three views, nothing wider than the screen.
  await page.evaluate(() => localStorage.setItem('vento-theme', 'dark'))
  await page.goto(`/finance/unmatched?entity=${victoria.id}&status=resolved`)
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(payment(page, /₦2,479,167\.00/)).toBeVisible()
  await fits(page)
})

test('reversing a Paystack receipt for the wrong sale puts the money back in the queue', async ({
  signIn,
  fixture,
  request,
}) => {
  const today = lagosToday()
  const money = startedVictoria(fixture)
  const adaeze = buyerOf(money, 'Adaeze Okonkwo')
  const victoria = fixture.entities.victoria
  const aisha = await signIn('finance')
  await paid(request, money, transfer(adaeze, '2,479,167', { sender: 'ADAEZE OKONKWO' }))
  const rct = await receiptOnSale(aisha, adaeze.saleId, '₦2,479,167.00')

  // Aisha asks; Olumide approves.
  await reverseForWrongSale(aisha, signIn, rct, '₦2,479,167')

  // Back in Unmatched money in, ready to match again.
  await openQueue(aisha, 1)
  await payment(aisha, /₦2,479,167\.00/).click()
  const row = details(aisha, `₦2,479,167.00 · ${today}`)
  await expect(row.getByText('Receipt reversed', { exact: true })).toBeVisible()
  await expect(row.getByRole('searchbox', { name: 'Find buyer' })).toBeVisible()
  await fits(aisha, wideOf(aisha) ? undefined : row)
  await openChecklist(aisha, victoria)
  await expect(openItem(aisha, 'Unmatched money in')).toContainText(
    '1 payment still in Unmatched money in · ₦2,479,167.00',
  )
})

test('matching clears the checklist; reversing the matched receipt reopens its row', async ({
  signIn,
  fixture,
  request,
}) => {
  const today = lagosToday()
  const money = startedVictoria(fixture)
  const victoria = fixture.entities.victoria
  const aisha = await signIn('finance')
  const wide = wideOf(aisha)
  await paid(request, money, transfer({ customerCode: 'CUS_000000000001' }, '2,479,167'))
  await openQueue(aisha, 1)

  // Matched to Adaeze's sale: nothing is left in the queue at the month's end.
  await payment(aisha, /₦2,479,167\.00/).click()
  const item = details(aisha, `₦2,479,167.00 · ${today}`)
  await item.getByRole('searchbox', { name: 'Find buyer' }).fill('Adaeze')
  await item
    .getByRole('list', { name: 'Subscriptions found' })
    .getByRole('button', { name: /Adaeze Okonkwo/ })
    .click()
  await item.getByRole('button', { name: 'Match and issue receipt ₦2,479,167.00' }).click()
  const issued = toast(aisha, /^RCT-\d{4} issued to Adaeze Okonkwo/)
  await expect(issued).toBeVisible()
  const rct = ((await issued.textContent()) ?? '').match(/RCT-\d{4}/)?.[0] ?? ''
  expect(rct).not.toBe('')
  if (!wide) await aisha.keyboard.press('Escape')
  await openChecklist(aisha, victoria)
  await expect(await doneItem(aisha, 'Unmatched money in')).toContainText(
    'Nothing left in Unmatched money in at',
  )

  // Reversed for the wrong sale: the row opens again, ready to match, and the checklist with it.
  await reverseForWrongSale(aisha, signIn, rct, '₦2,479,167')
  await openQueue(aisha, 1)
  await payment(aisha, /₦2,479,167\.00/).click()
  const again = details(aisha, `₦2,479,167.00 · ${today}`)
  await expect(again.getByText('Unknown account', { exact: true }).first()).toBeVisible()
  await expect(again.getByRole('searchbox', { name: 'Find buyer' })).toBeVisible()
  if (!wide) await aisha.keyboard.press('Escape')
  await chip(aisha, 'Matched').click()
  await expect(aisha.getByText('Nothing matched yet.', { exact: false })).toBeVisible()
  await openChecklist(aisha, victoria)
  await expect(openItem(aisha, 'Unmatched money in')).toContainText(
    '1 payment still in Unmatched money in · ₦2,479,167.00',
  )
})
