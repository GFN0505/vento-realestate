import type { Page } from '@playwright/test'
import { checked } from '../support/manual-journal'
import { expect, fits, state, test, toast } from '../support/paystack'

// J-FIN-14 steps 4–6 (three ways to get paid B4; decisions 0091, 0097): two buyers told Victoria
// Gardens "I've sent it" on the payment page. Aisha opens "2 transfers to check" from her Home
// queue: Adaeze's, waiting over 3 days, is amber. She opens it, sees the reference as Adaeze typed
// it and the account she was shown, and records the receipt from it with the seen-in-bank tick;
// the notice moves under Received. Emeka's isn't in the bank: she marks it with a reason, and it
// moves under Not in the bank. At 1280 px and 375 px, axe in light and dark.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

type Notice = { id: string; buyer: string; sale: string; amount: string; sentOn: string }
type World = { today: string; stale: Notice; fresh: Notice }

const sheetOf = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name })
/** A notice in the list: the row's date button on a computer, the card on a phone. */
const row = (page: Page, buyer: string) =>
  page
    .getByRole('table', { name: 'Transfers to check' })
    .or(page.getByRole('list', { name: 'Transfers to check' }))
    .getByRole('button', { name: new RegExp(buyer) })

test('J-FIN-14: check the transfers buyers told us about, record one, mark one not in the bank', async ({
  signIn,
  fixture,
}) => {
  const world = (await state(fixture, 'notices')) as unknown as World
  const victoria = fixture.entities.victoria
  const aisha = await signIn('finance')

  // 1. Home: "2 transfers to check", amber because one waited over 3 days.
  await aisha.goto(`/?entity=${victoria.id}`)
  const item = aisha
    .getByRole('list', { name: 'Your queue' })
    .getByRole('listitem')
    .filter({ hasText: '2 transfers to check' })
  await expect(item).toContainText('1 over 3 days')
  await item.getByRole('link').click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Transfers to check' })).toBeVisible()
  await expect(row(aisha, world.stale.buyer)).toBeVisible()
  await expect(aisha.getByText('Waiting over 3 days')).toBeVisible()
  await checked(aisha)

  // 2. Adaeze's notice: her reference as she typed it, the account she saw.
  await row(aisha, world.stale.buyer).click()
  const notice = sheetOf(aisha, 'Adaeze Okonkwo')
  await expect(notice.getByText('as the buyer typed it')).toBeVisible()
  await expect(notice.getByText('FT-E2E-01')).toBeVisible()
  await expect(notice.getByText('The bank details the buyer saw')).toBeVisible()
  await fits(aisha, notice)

  // 3. Record receipt from it: filled, and the tick names the amount and the account.
  await notice.getByRole('button', { name: 'Record receipt' }).click()
  const record = sheetOf(aisha, 'Record receipt')
  await expect(record.getByText('Adaeze says they sent ₦500,000.00')).toBeVisible()
  await expect(record.getByLabel('Amount')).toHaveValue(/500,000/)
  await record.getByRole('button', { name: 'Record ₦500,000.00 receipt' }).click()
  await expect(record.getByText("Tick that you've seen the money in the bank")).toBeVisible()
  await record.getByRole('checkbox', { name: /^I’ve seen ₦500,000\.00 in / }).check()
  await record.getByRole('button', { name: 'Record ₦500,000.00 receipt' }).click()
  await expect(toast(aisha, /^RCT-\d+ · ₦500,000\.00 recorded/)).toBeVisible()
  await expect(record).toBeHidden()
  await expect(row(aisha, world.stale.buyer)).toBeHidden()
  // Focus carries on down the list: Emeka's is next.
  await expect(row(aisha, world.fresh.buyer)).toBeFocused({ timeout: 10_000 })
  await aisha.getByRole('button', { name: 'Received', exact: true }).click()
  await expect(row(aisha, world.stale.buyer)).toBeVisible()
  await expect(aisha.getByText(/^RCT-\d+ · by /)).toBeVisible()

  // 4. Emeka's isn't in the bank: a reason, a note for Finance only.
  await aisha.getByRole('button', { name: 'Waiting', exact: true }).click()
  await row(aisha, world.fresh.buyer).click()
  const emeka = sheetOf(aisha, 'Emeka Obi')
  await emeka.getByRole('button', { name: 'Not in the bank' }).click()
  await emeka.getByRole('radio', { name: 'Not in our account yet' }).check()
  await emeka.getByLabel('Note for Finance (optional)').fill('Checked Wema this morning')
  await emeka.getByRole('button', { name: 'Mark not in the bank' }).click()
  await expect(toast(aisha, 'Marked not in the bank')).toBeVisible()
  await expect(emeka).toBeHidden()
  await expect(aisha.getByText('No transfers to check.', { exact: false })).toBeVisible()
  await aisha.getByRole('button', { name: 'Not in the bank', exact: true }).click()
  await expect(row(aisha, world.fresh.buyer)).toBeVisible()
  await expect(aisha.getByText(/^Not in our account yet · by /)).toBeVisible()
  await checked(aisha)

  // 5. Dark: the list and a notice, nothing wider than the screen.
  await aisha.evaluate(() => localStorage.setItem('vento-theme', 'dark'))
  await aisha.goto(
    `/finance/transfers-to-check?entity=${victoria.id}&status=not_seen&item=${world.fresh.id}`,
  )
  await expect(aisha.locator('html')).toHaveClass(/dark/)
  await expect(sheetOf(aisha, 'Emeka Obi')).toBeVisible()
  await checked(aisha)
})
