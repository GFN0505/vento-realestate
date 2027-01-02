import type { Page } from '@playwright/test'
import { runFixture } from '../support/fixtures'
import { checked } from '../support/manual-journal'
import { expect, type ReceiptsFixture, test, toastOf } from '../support/receipts'

// J-FIN-09 step 5 (three ways to get paid B7, decision 0098): the bank details buyers see change
// only once the Owner approves. Aisha changes Victoria Gardens' Wema account number: the sheet
// says it needs the Owner's approval, the account waits with its old number still on letters,
// and Olumide sees old → new and approves; then new letters print the new number. A new account
// shown on letters waits hidden and stays hidden when he declines. Turning *Show on letters* off
// is instant. At 1280 px and 375 px (the mobile project), axe in light and dark.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const WHY = 'Wema gave us a new collections account'

/** What new letters, statements, reminders and the payment page print for the company. */
const shown = (fixture: ReceiptsFixture, company: 'victoria' | 'parkview') =>
  runFixture<string[]>('bank-accounts-shown', fixture.organizationId, fixture.entities[company].id)

const sheetOf = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name })
const rowOf = (page: Page, number: string) =>
  page.getByRole('listitem').filter({ hasText: number }).first()

async function openAccount(page: Page, number: string) {
  await page.goto('/finance/bank-accounts')
  await rowOf(page, number).getByRole('button').first().click()
}

async function sendWhy(page: Page) {
  const why = page.getByRole('dialog').filter({ has: page.getByLabel('Why?') })
  await expect(why).toContainText('Needs approval by Owner')
  await why.getByLabel('Why?').fill(WHY)
  await why.getByRole('button', { name: /^Send/ }).click()
}

test('J-FIN-09: a changed bank account waits for the Owner, then letters print the new one', async ({
  signIn,
  fixture,
}) => {
  const aisha = await signIn('finance')
  await openAccount(aisha, '0123456789')
  const sheet = sheetOf(aisha, 'Wema Bank ··6789')
  await sheet.getByLabel('Account number').fill('0123456780')
  // Said before saving: the Owner approves, and buyers keep the current details meanwhile.
  await expect(sheet.getByText("Needs the Owner's approval")).toBeVisible()
  await checked(aisha)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await sendWhy(aisha)
  await expect(toastOf(aisha, /^Change sent to .+ for approval$/)).toBeVisible()
  const row = rowOf(aisha, '0123456789')
  await expect(row.getByText('Waiting for the Owner')).toBeVisible()
  await expect(row).toContainText('Waiting to change to: Wema Bank 0123456780')
  expect(shown(fixture, 'victoria')).toEqual(['Wema Bank 0123456789'])
  await checked(aisha)

  // Olumide sees the old and the new number side by side and approves.
  const olumide = await signIn('owner')
  await olumide.goto('/approvals')
  await olumide
    .getByRole('link', { name: /Change the bank details buyers see · Victoria Gardens/ })
    .first()
    .click()
  const changes = olumide.getByRole('table', { name: 'What changes' })
  await expect(changes.getByText('0123456789')).toBeVisible()
  await expect(changes.getByText('0123456780')).toBeVisible()
  const payInto = olumide.getByRole('region', { name: 'Buyers will pay into' })
  await expect(payInto).toContainText('Wema Bank 0123456780')
  await checked(olumide)
  await olumide.getByRole('button', { name: 'Approve new bank details' }).click()
  // One confirm, in the account's words (review U2).
  const confirm = olumide.getByRole('alertdialog', {
    name: `Change where buyers pay ${fixture.entities.victoria.name}?`,
  })
  await expect(confirm).toContainText('Buyers will be told to pay into Wema Bank 0123456780')
  await confirm.getByRole('button', { name: 'Approve new bank details' }).click()
  await expect(toastOf(olumide, 'Approved').first()).toBeVisible()
  expect(shown(fixture, 'victoria')).toEqual(['Wema Bank 0123456780'])

  await aisha.reload()
  const after = rowOf(aisha, '0123456780')
  await expect(after).toBeVisible()
  await expect(after.getByText('Waiting for the Owner')).toBeHidden()
})

test('a new account shown on letters waits hidden, and stays hidden when the Owner declines', async ({
  signIn,
  fixture,
}) => {
  const aisha = await signIn('finance')
  await aisha.goto('/finance/bank-accounts')
  await aisha.getByRole('button', { name: 'Add account' }).locator('visible=true').first().click()
  const sheet = sheetOf(aisha, 'Add account')
  await sheet.getByLabel('Company').selectOption({ label: fixture.entities.victoria.name })
  await sheet.getByLabel('Bank', { exact: true }).selectOption({ label: 'Guaranty Trust Bank' })
  await sheet.getByLabel('Account name').fill('Victoria Gardens Dev. Ltd – Deposits')
  await sheet.getByLabel('Account number').fill('0234567891')
  await expect(sheet.getByText("Needs the Owner's approval")).toBeVisible()
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await sendWhy(aisha)
  await expect(toastOf(aisha, /^Guaranty Trust Bank ··7891 added · sent to/)).toBeVisible()
  const row = rowOf(aisha, '0234567891')
  await expect(row.getByText('Waiting for the Owner')).toBeVisible()
  await expect(row).toContainText('Not on letters')
  expect(shown(fixture, 'victoria')).toEqual(['Wema Bank 0123456789'])

  const olumide = await signIn('owner')
  await olumide.goto('/approvals')
  await olumide
    .getByRole('link', { name: /Show a new bank account on letters · Victoria Gardens/ })
    .first()
    .click()
  await olumide.getByRole('button', { name: 'Reject' }).click()
  await olumide.getByLabel('Comment (required to reject)').fill('Not our account')
  await olumide
    .getByRole('button', { name: /^Reject/ })
    .last()
    .click()
  await expect(toastOf(olumide, 'Rejected').first()).toBeVisible()
  expect(shown(fixture, 'victoria')).toEqual(['Wema Bank 0123456789'])
  await aisha.reload()
  await expect(rowOf(aisha, '0234567891')).toContainText('Not on letters')
  await expect(rowOf(aisha, '0234567891')).toContainText(
    'The account is saved but stays off letters.',
  )
  await expect(rowOf(aisha, '0234567891').getByText('Waiting for the Owner')).toBeHidden()
})

test('turning Show on letters off takes effect at once, with no approval', async ({
  signIn,
  fixture,
}) => {
  const aisha = await signIn('finance')
  await openAccount(aisha, '0690000031')
  const sheet = sheetOf(aisha, 'Access Bank ··0031')
  await sheet.getByRole('switch', { name: 'Shown on letters and reminders' }).click()
  await expect(sheet.getByText("Needs the Owner's approval")).toBeHidden()
  await sheet.getByRole('button', { name: 'Save account' }).click()
  await expect(toastOf(aisha, 'Access Bank ··0031 saved')).toBeVisible()
  await expect(rowOf(aisha, '0690000031')).toContainText('Not on letters')
  expect(shown(fixture, 'parkview')).toEqual([])
})

test('restoring an account that was shown asks the Owner with a Why?', async ({
  signIn,
  fixture,
}) => {
  const aisha = await signIn('finance')
  await aisha.goto('/finance/bank-accounts')
  await aisha.getByRole('button', { name: /^Actions for Wema Bank/ }).click()
  await aisha.getByRole('menuitem', { name: 'Archive' }).click()
  await expect(toastOf(aisha, /Wema Bank ··6789 archived/)).toBeVisible()
  expect(shown(fixture, 'victoria')).toEqual([])
  // Undo on the toast: the account was on letters, so the Owner decides (answer 3).
  await aisha.getByRole('button', { name: 'Undo' }).click()
  const why = aisha.getByRole('dialog').filter({ has: aisha.getByLabel('Why?') })
  await expect(why).toContainText('Restore this bank account to letters')
  await why.getByLabel('Why?').fill(WHY)
  await why.getByRole('button', { name: /^Send/ }).click()
  await expect(
    toastOf(aisha, /^Wema Bank ··6789 restored · sent to .+ for approval$/),
  ).toBeVisible()
  const row = rowOf(aisha, '0123456789')
  await expect(row.getByText('Waiting for the Owner')).toBeVisible()
  await expect(row).toContainText('Not on letters')
  expect(shown(fixture, 'victoria')).toEqual([])
  await checked(aisha)

  const olumide = await signIn('owner')
  await olumide.goto('/approvals')
  await olumide
    .getByRole('link', { name: /Restore a bank account to letters · Victoria Gardens/ })
    .first()
    .click()
  await olumide.getByRole('button', { name: 'Approve and show on letters' }).click()
  await olumide
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Approve and show on letters' })
    .click()
  await expect(toastOf(olumide, 'Approved').first()).toBeVisible()
  expect(shown(fixture, 'victoria')).toEqual(['Wema Bank 0123456789'])
})
