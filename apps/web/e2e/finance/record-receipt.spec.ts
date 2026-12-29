import { dayText, lagosToday } from '../support/fx-rates'
import { expect, openSubscription, recordSheetOf, test, toastOf } from '../support/receipts'
import { runCommand } from '../support/sign-in'

// J-FIN-01 (payments slice 2): Aisha (Finance) records the money that comes in. The preview shows
// where it goes, the deposit makes the sale active, a pound plan is offered the CBN rate (Finance
// slice 7), a repeat is
// caught, and cash at the limit is held until someone else (Ngozi, Compliance) clears it.

test.setTimeout(120_000)

test("Adaeze's deposit and legal fee: the preview, then the sale goes active and the receipt is listed", async ({
  signIn,
}) => {
  const page = await signIn('finance')
  await openSubscription(page, 'Adaeze Okonkwo')
  await page.getByRole('button', { name: 'Record receipt' }).click()
  const sheet = recordSheetOf(page)
  await expect(sheet.getByText('Type the amount to see where it goes.')).toBeVisible()

  // Nothing typed: the amount is asked for, in plain words, and gets the cursor.
  await sheet.getByRole('button', { name: 'Record receipt' }).click()
  await expect(sheet.getByText('Enter the amount received')).toBeVisible()
  await expect(sheet.getByLabel('Amount')).toBeFocused()

  await sheet.getByLabel('Amount').fill('29750000')
  await expect(sheet.getByText('Deposit', { exact: true })).toBeVisible()
  await expect(sheet.getByText('Legal fee', { exact: true })).toBeVisible()
  await expect(sheet.getByText('Deposit fully paid.')).toBeVisible()
  await sheet.getByLabel('Reference').fill('FT26347ADZ01')
  await sheet.getByRole('button', { name: 'Record ₦29,750,000.00 receipt' }).click()
  await expect(toastOf(page, /RCT-\d{4} · .+ recorded/)).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(page.getByText('Active', { exact: true }).first()).toBeVisible()
  const payments = page.getByRole('region', { name: 'Payments' })
  await expect(payments.getByText('₦29,750,000.00')).toBeVisible()
  await expect(payments.getByRole('button', { name: /^Download PDF, RCT-/ })).toBeVisible()

  // The same money again: the possible duplicate is named, with Record anyway and Open.
  await page.getByRole('button', { name: 'Record receipt' }).click()
  await sheet.getByLabel('Amount').fill('29750000')
  await sheet.getByLabel('Reference').fill('FT26347ADZ01')
  await sheet.getByRole('button', { name: 'Record ₦29,750,000.00 receipt' }).click()
  await expect(sheet.getByText(/has the same reference and amount/)).toBeVisible()
  await expect(sheet.getByRole('link', { name: /^Open RCT-/ })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Record anyway' })).toBeVisible()
  // Cancel with something typed asks first.
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Discard' }).click()
  await expect(sheet).toBeHidden()
})

test.describe('with the seeded CBN rate', () => {
  test.use({ fx: true })

  test("Chidi's pound deposit is offered the CBN rate, and an edited rate is marked", async ({
    signIn,
  }) => {
    const page = await signIn('finance')
    await openSubscription(page, 'Chidi Eze')
    await page.getByRole('button', { name: 'Record receipt' }).click()
    const sheet = recordSheetOf(page)
    await sheet.getByLabel('Amount').fill('12600')
    // The CBN rate the seed adds (his sale's rate, dated today) is offered in one line.
    await expect(sheet.getByText('₦1,960/£')).toBeVisible()
    await expect(sheet.getByText(`CBN · ${dayText(lagosToday())}`, { exact: true })).toBeVisible()
    await sheet.getByRole('button', { name: 'Edit the exchange rate' }).click()
    await sheet.getByLabel(/^FX rate/).fill('1999.20')
    await expect(sheet.getByText('Edited')).toBeVisible()
    await expect(sheet.getByText('differs from CBN by 2.0%')).toBeVisible()
    await sheet.getByRole('button', { name: 'Use CBN rate' }).click()
    await expect(sheet.getByText('Edited')).toHaveCount(0)
    await sheet.getByRole('radio', { name: 'Foreign transfer' }).click()
    await sheet.getByLabel('Reference').fill('SWIFT-CE-12600')
    await sheet.getByRole('button', { name: 'Record £12,600.00 (≈ ₦24,696,000) receipt' }).click()
    await expect(toastOf(page, /RCT-\d{4} · .+ recorded/)).toBeVisible()
    await expect(
      page.getByRole('region', { name: 'Payments' }).getByText('£12,600.00'),
    ).toBeVisible()
  })
})

test('Record receipt from ⌘K picks the subscription first', async ({ signIn }) => {
  const page = await signIn('finance')
  await runCommand(page, 'Record receipt')
  const sheet = recordSheetOf(page)
  await sheet.getByLabel('Subscription').fill('Adaeze')
  await sheet.getByRole('button', { name: /Adaeze Okonkwo/ }).click()
  await expect(sheet.getByText(/Adaeze Okonkwo · SUB-\d{4}/)).toBeVisible()
  await sheet.getByRole('button', { name: 'Pick another subscription' }).click()
  await expect(sheet.getByLabel('Subscription')).toBeVisible()
})

test("cash at the limit is held; Aisha can't clear her own; Ngozi clears it from the subscription", async ({
  signIn,
}) => {
  const page = await signIn('finance')
  await openSubscription(page, 'Adaeze Okonkwo')
  await page.getByRole('button', { name: 'Record receipt' }).click()
  const sheet = recordSheetOf(page)
  await sheet.getByLabel('Amount').fill('5000000')
  await sheet.getByRole('radio', { name: 'Cash' }).click()
  await expect(
    sheet.getByText(/held for AML review\. It counts on what Adaeze has paid now/),
  ).toBeVisible()
  await sheet.getByRole('button', { name: 'Record and hold for review' }).click()
  const held = page.getByRole('dialog', { name: /RCT-\d{4} held for AML review/ })
  await expect(held.getByText(/It counts on what Adaeze has paid now/)).toBeVisible()
  await held.getByRole('link', { name: /^Open RCT-/ }).click()
  await expect(page.getByText('Held for AML review').first()).toBeVisible()
  // The recorder can't clear: the reason is said in place, no Clear button.
  await expect(page.getByRole('button', { name: 'Clear', exact: true })).toHaveCount(0)
  const receiptUrl = page.url()

  // Ngozi has Compliance but not Finance: she clears from the subscription's Payments card.
  const ngozi = await signIn('landLegal')
  await openSubscription(ngozi, 'Adaeze Okonkwo')
  const payments = ngozi.getByRole('region', { name: 'Payments' })
  await payments.getByRole('button', { name: 'Clear', exact: true }).click()
  const confirm = ngozi.getByRole('alertdialog', { name: /^Clear held cash, RCT-\d{4}/ })
  await confirm.getByLabel('Note').fill('Teller slip and ID seen; source of funds explained.')
  await confirm.getByRole('button', { name: 'Clear and send receipt' }).click()
  await expect(toastOf(ngozi, /RCT-\d{4} cleared/)).toBeVisible()
  // Cleared: no longer held, and its PDF is on the row.
  await expect(payments.getByText('Held for AML review')).toHaveCount(0)
  await expect(payments.getByRole('button', { name: /^Download PDF, RCT-\d{4}$/ })).toBeVisible()

  await page.goto(receiptUrl)
  await expect(page.getByText(/Cleared by/).first()).toBeVisible()
})

test('a dropped answer and a retry record the money once', async ({ signIn }) => {
  const page = await signIn('finance')
  await openSubscription(page, 'Adaeze Okonkwo')
  // The first send reaches the server and records; its answer never comes back.
  let dropped = false
  await page.route('**/rpc/finance/receipts/record**', async (route) => {
    if (dropped) return route.continue()
    dropped = true
    await route.fetch()
    await route.abort('connectionreset')
  })
  await page.getByRole('button', { name: 'Record receipt' }).click()
  const sheet = recordSheetOf(page)
  await sheet.getByLabel('Amount').fill('29750000')
  await sheet.getByLabel('Reference').fill('FT26347RETRY')
  const record = sheet.getByRole('button', { name: 'Record ₦29,750,000.00 receipt' })
  await record.click()
  await expect(sheet.getByText(/Check your connection and try again/)).toBeVisible()
  // What was typed stays; the same sheet sends again with the same key.
  await expect(sheet.getByLabel('Reference')).toHaveValue('FT26347RETRY')
  await record.click()
  await expect(toastOf(page, /RCT-\d{4} · ₦29,750,000\.00 recorded/)).toBeVisible()
  const payments = page.getByRole('region', { name: 'Payments' })
  await expect(payments.getByRole('listitem')).toHaveCount(1)
})

test('the amount refuses a European format and says why', async ({ signIn }) => {
  const page = await signIn('finance')
  await openSubscription(page, 'Adaeze Okonkwo')
  await page.getByRole('button', { name: 'Record receipt' }).click()
  const sheet = recordSheetOf(page)
  const amount = sheet.getByLabel('Amount')
  await amount.click()
  await page.keyboard.insertText('1.000.000,50')
  await expect(sheet.getByText('Use one decimal point, like 1,000,000.50')).toBeVisible()
  await expect(amount).toHaveValue('')
  await amount.fill('1000000.50')
  await expect(sheet.getByText('Use one decimal point, like 1,000,000.50')).toBeHidden()
})
