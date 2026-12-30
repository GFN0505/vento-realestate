import {
  card,
  clipboard,
  connectSheet,
  expect,
  fits,
  key,
  openIntegrations,
  panel,
  state,
  test,
  testKeyIn,
  toast,
} from '../support/paystack'
import { runCommand } from '../support/sign-in'

// Every control on the Paystack screens (Finance slice 11 PR 4): Integrations' cards in all their
// states, the connect and settlement sheets, Disconnect, the buyers' accounts panel, the Bank
// accounts gateway row, the sale page line, ⌘K, the checklist row and the Owner's approval. The
// journey itself is PR 5's.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test('the cards and the connect sheet: refusals, show and hide, discard on close', async ({
  signIn,
  fixture,
}) => {
  const { victoria, parkview, lekki } = fixture.entities
  const ikoyi = fixture.paystack.ikoyi
  const page = await signIn('finance')
  await openIntegrations(page)
  await expect(page.getByRole('region', { name: 'Paystack' })).toHaveCount(4)
  for (const c of [victoria, parkview, lekki, ikoyi]) {
    await expect(card(page, c.name).getByText('Not connected')).toBeVisible()
    await expect(card(page, c.name).getByRole('button', { name: 'Connect Paystack' })).toBeVisible()
  }
  await fits(page)

  // A company with no naira bank account: nothing to test, and a way to add one.
  await card(page, ikoyi.name).getByRole('button', { name: 'Connect Paystack' }).click()
  const sheet = connectSheet(page)
  await expect(
    sheet.getByText(`Add ${ikoyi.name}'s naira bank account first. Paystack pays out into it.`),
  ).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Test connection' })).toHaveCount(0)
  await sheet.getByRole('link', { name: 'Add bank account' }).click()
  await expect(page).toHaveURL(/\/finance\/bank-accounts/)
  await page.goBack()
  if (await connectSheet(page).isVisible()) {
    await connectSheet(page).getByRole('button', { name: 'Cancel' }).click()
  }
  await expect(connectSheet(page)).toBeHidden()

  await card(page, victoria.name).getByRole('button', { name: 'Connect Paystack' }).click()
  await expect(page).toHaveURL(new RegExp(`sheet=connect&company=${victoria.id}`))
  await fits(page, sheet)
  const field = sheet.locator('input[name="paystack-secret-key"]')
  const settles = sheet.getByLabel('Settles to')

  // Nothing typed: Test connection says what's wrong and focuses the field.
  await sheet.getByRole('button', { name: 'Test connection' }).click()
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(field).toBeFocused()
  await field.fill('pk_test_public')
  await field.blur()
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await field.fill(key())
  await expect(field).not.toHaveAttribute('aria-invalid', 'true')
  // Never a password field, never in a form: no browser offers to save the key (review fix 1).
  const masked = () =>
    field.evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-text-security'))
  await expect(field).toHaveAttribute('type', 'text')
  await expect(field).toHaveAttribute('autocomplete', 'off')
  expect(await field.evaluate((el) => el.closest('form'))).toBeNull()
  await expect(sheet.locator('input[type="password"]')).toHaveCount(0)
  expect(await masked()).toBe('disc')
  await sheet.getByRole('button', { name: 'Show key' }).click()
  expect(await masked()).toBe('none')
  await sheet.getByRole('button', { name: 'Hide key' }).click()
  expect(await masked()).toBe('disc')
  // Two naira accounts, so nothing is pre-filled.
  await sheet.getByRole('button', { name: 'Test connection' }).click()
  await expect(sheet.getByText('Choose where Paystack pays out')).toBeVisible()

  await testKeyIn(page, 'sk_live_abcdefgh12345678', '6789')
  await expect(sheet.getByText('takes Paystack test keys only')).toBeVisible()
  await testKeyIn(page, key('rejected'))
  await expect(sheet.getByText("Paystack didn't accept this key.", { exact: false })).toBeVisible()
  await expect(field).toHaveValue(key('rejected'))
  await testKeyIn(page, key('slow'))
  await expect(sheet.getByRole('alert')).toContainText("Paystack didn't answer")
  await expect(sheet.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(field).toHaveValue(key('slow'))

  await testKeyIn(page, key('novas'))
  await expect(sheet.getByText('Test key ••••a91c works.')).toBeVisible()
  // Plan §2 rule 3: the product's words, not Paystack's raw refusal. Soft, so the rest runs.
  await expect
    .soft(sheet.getByRole('status'))
    .toContainText("Paystack hasn't turned on dedicated virtual accounts for this business.")
  await sheet.getByRole('button', { name: 'Use a different key' }).click()
  await expect(field).toHaveValue('')
  await testKeyIn(page, key())
  await expect(sheet.getByRole('status')).toContainText(
    'Buyers can get their own accounts at Test Bank. 5 buyers with open naira sales will get one.',
  )
  await expect(sheet.getByRole('status')).toContainText('Settles to Wema Bank ··6789')
  await expect(sheet.getByText('Needs approval by Owner.')).toBeVisible()
  expect(page.url()).not.toContain('sk_test')
  await fits(page, sheet)

  // A tested connection asks before it is thrown away: Cancel, Escape and the X.
  const confirm = page.getByRole('alertdialog', { name: 'Discard your changes?' })
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await confirm.getByRole('button', { name: 'Keep editing' }).click()
  await expect(sheet.getByText('Test key ••••a91c works.')).toBeVisible()
  await page.keyboard.press('Escape')
  await confirm.getByRole('button', { name: 'Keep editing' }).click()
  await sheet.getByRole('button', { name: 'Close' }).click()
  await confirm.getByRole('button', { name: 'Discard changes' }).click()
  await expect(sheet).toBeHidden()
  await expect(page).not.toHaveURL(/sheet=/)
  await expect(card(page, victoria.name).getByText('Not connected')).toBeVisible()

  // Typed and untested asks too; an untouched sheet just closes.
  await card(page, victoria.name).getByRole('button', { name: 'Connect Paystack' }).click()
  await expect(field).toHaveValue('')
  await field.fill('sk_test_half')
  await page.goBack()
  await confirm.getByRole('button', { name: 'Discard changes' }).click()
  await expect(sheet).toBeHidden()
  await card(page, victoria.name).getByRole('button', { name: 'Connect Paystack' }).click()
  await expect(settles).toHaveValue('')
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()

  // The discarded key was let go: another company may use it.
  await card(page, lekki.name).getByRole('button', { name: 'Connect Paystack' }).click()
  await testKeyIn(page, key())
  await expect(sheet.getByText('Test key ••••a91c works.')).toBeVisible()
})

test('send, wait, cancel, the Owner approves, then every control of a live connection', async ({
  signIn,
  fixture,
}) => {
  const { victoria, parkview } = fixture.entities
  const aisha = await signIn('finance')
  const vg = card(aisha, victoria.name)
  const sheet = connectSheet(aisha)

  const send = async () => {
    await vg.getByRole('button', { name: 'Connect Paystack' }).click()
    await testKeyIn(aisha, key(), '6789')
    await sheet.getByRole('button', { name: 'Send for approval' }).click()
    const why = aisha.getByRole('dialog').filter({ has: aisha.getByLabel('Why?') })
    await why.getByLabel('Why?').fill('Buyers want to pay by transfer')
    await why.getByRole('button', { name: /^Send/ }).click()
    await expect(toast(aisha, 'Sent for approval')).toBeVisible()
    await expect(aisha.getByRole('dialog')).toHaveCount(0)
  }

  await openIntegrations(aisha)
  await send()
  // Waiting.
  await expect(vg.getByText('Waiting for approval by Olumide Bankole')).toBeVisible()
  await expect(vg).toContainText('Test · key ••••a91c')
  await expect(vg).toContainText('Wema Bank ··6789')
  await expect(vg).toContainText("Paystack can't reach a local address.")
  await vg.getByRole('button', { name: 'Copy webhook address' }).click()
  await expect(toast(aisha, 'Webhook address copied')).toBeVisible()
  await expect(vg.getByRole('button', { name: 'Copy webhook address' })).toContainText('Copied')
  expect(await clipboard(aisha)).toMatch(/\/api\/webhooks\/paystack\/[0-9a-f-]{36}$/)
  await fits(aisha)
  // A waiting company's sheet can't be opened from the address.
  await openIntegrations(aisha, `?sheet=connect&company=${victoria.id}`)
  await expect(aisha).not.toHaveURL(/sheet=/)
  await expect(connectSheet(aisha)).toHaveCount(0)
  await vg.getByRole('button', { name: 'Cancel request' }).click()
  await expect(toast(aisha, /cancelled/i)).toBeVisible()
  await expect(vg.getByText('Not connected')).toBeVisible()
  await send()

  // The Owner approves, confirming the processor notice; Cancel in the confirm changes nothing.
  const olumide = await signIn('owner')
  await olumide.goto('/approvals')
  await olumide
    .getByRole('link', { name: new RegExp(`Connect Paystack · ${victoria.name}`) })
    .click()
  await expect(olumide.getByText('5 buyers will get their own account')).toBeVisible()
  await olumide.getByRole('button', { name: 'Approve connection' }).click()
  const confirm = olumide.getByRole('alertdialog', {
    name: `Connect Paystack for ${victoria.name}?`,
  })
  await expect(confirm).toContainText('Our buyers have been told')
  await expect(confirm).toContainText("Paystack, the company's payment processor, then holds")
  await fits(olumide, confirm)
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirm).toBeHidden()
  await olumide.getByRole('button', { name: 'Approve connection' }).click()
  await confirm.getByRole('button', { name: 'Approve connection' }).click()
  await expect(toast(olumide, `Connect Paystack · ${victoria.name} approved`)).toBeVisible()

  // Connected: four get an account, Halima's phone needs attention.
  await openIntegrations(aisha)
  await expect(vg.getByText('Connected', { exact: true })).toBeVisible()
  await expect(vg).toContainText('No events yet')
  await expect(vg).toContainText('4 of 5 have their own account · 1 needs attention', {
    timeout: 30_000,
  })
  await vg.getByRole('button', { name: 'Copy webhook address' }).click()
  await expect(toast(aisha, 'Webhook address copied')).toBeVisible()
  await fits(aisha)

  // The panel: chips, the fix link, Try again refused while the phone is still missing, Copy.
  await vg.getByRole('button', { name: 'Show' }).click()
  const p = panel(aisha)
  await expect(p.getByRole('listitem')).toHaveCount(1)
  await expect(p.getByRole('listitem')).toContainText('No phone number')
  // Finance can't edit contacts: who to ask, and Try again, which says the phone is still missing.
  await expect(p.getByRole('listitem')).toContainText('Ask Sales to add a phone number.')
  await expect(p.getByRole('link', { name: /Add phone/ })).toHaveCount(0)
  await p.getByRole('button', { name: /^Try again for / }).click()
  await expect(toast(aisha, /still has no phone number/)).toBeVisible()
  await fits(aisha, p)
  await p.getByRole('button', { name: 'Try all again' }).click()
  await expect(toast(aisha, "No buyer's account needs trying again.")).toBeVisible()
  await p.getByRole('button', { name: /^Being set up/ }).click()
  await expect(aisha).toHaveURL(/status=pending/)
  await expect(p.getByText('No buyer is waiting for an account.')).toBeVisible()
  await expect(p.getByRole('button', { name: 'Try all again' })).toHaveCount(0)
  await p.getByRole('button', { name: /^Have one/ }).click()
  await expect(p.getByRole('listitem')).toHaveCount(4)
  const adaeze = p.getByRole('listitem').filter({ hasText: 'Adaeze Okonkwo' })
  await expect(adaeze).toContainText(/Test Bank · 99\d{8} · VENTO\/ADAEZE OKONKWO/)
  await adaeze.getByRole('button', { name: "Copy Adaeze Okonkwo's account number" }).click()
  await expect(toast(aisha, 'Account number copied')).toBeVisible()
  const number = await clipboard(aisha)
  expect(number).toMatch(/^99\d{8}$/)
  await fits(aisha, p)
  await adaeze.getByRole('link', { name: 'Adaeze Okonkwo' }).click()
  await expect(aisha).toHaveURL(/\/contacts\//)
  await aisha.goBack()
  await expect(p.getByRole('listitem')).toHaveCount(4)
  await p.getByRole('button', { name: /^Need attention/ }).click()
  await expect(aisha).not.toHaveURL(/status=/)
  // Close returns focus to Show.
  await p.getByRole('button', { name: 'Close' }).click()
  await expect(vg.getByRole('button', { name: 'Show' })).toBeFocused()
  await expect(p).toBeHidden()
  await expect(aisha).not.toHaveURL(/panel=/)

  // The sale page line.
  await aisha.goto(`/sales/subscriptions/${fixture.paystack.sales['Adaeze Okonkwo']}`)
  await expect(aisha.getByText('Pay by transfer')).toBeVisible()
  await expect(aisha.getByText(`Test Bank · ${number} · VENTO/ADAEZE OKONKWO`)).toBeVisible()
  await aisha.getByRole('button', { name: "Copy Adaeze Okonkwo's account number" }).click()
  await expect(toast(aisha, 'Account number copied')).toBeVisible()
  expect(await clipboard(aisha)).toBe(number)
  await fits(aisha)
  // A pound sale has none.
  await aisha.goto(`/sales/subscriptions/${fixture.paystack.sales['Chidi Eze']}`)
  await expect(aisha.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(aisha.getByText('Pay by transfer')).toHaveCount(0)

  // Bank accounts: the gateway row is text only; the bank rows still open.
  await aisha.goto('/finance/bank-accounts')
  const gateway = aisha.getByText(`Paystack · ${victoria.name}`)
  await expect(gateway).toBeVisible()
  await expect(aisha.getByText('Money buyers pay online, until Paystack pays it out')).toBeVisible()
  // The one menu on the gateway holds View ledger only (CHANGES.md, 30 Dec).
  await aisha.getByRole('button', { name: `Actions for Paystack · ${victoria.name}` }).click()
  await expect(aisha.getByRole('menuitem')).toHaveText(['View ledger'])
  await aisha.keyboard.press('Escape')
  await gateway.click()
  await expect(aisha.getByRole('dialog')).toHaveCount(0)
  await fits(aisha)

  // The same key on another company is refused.
  await openIntegrations(aisha)
  await card(aisha, parkview.name).getByRole('button', { name: 'Connect Paystack' }).click()
  await testKeyIn(aisha, key())
  await expect(
    sheet.getByText(`This key is already connected for ${victoria.name}.`, { exact: false }),
  ).toBeVisible()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await aisha.getByRole('alertdialog').getByRole('button', { name: 'Discard changes' }).click()

  // ⋯ Change keys: the same account, then a different one. Nothing is sent.
  const menu = vg.getByRole('button', { name: `Paystack actions for ${victoria.name}` })
  const changeKeys = async (value: string) => {
    await menu.click()
    await aisha.getByRole('menuitem', { name: 'Change keys' }).click()
    await expect(aisha.getByRole('dialog', { name: 'Change keys' })).toBeVisible()
    await testKeyIn(aisha, value)
  }
  const drop = async () => {
    await sheet.getByRole('button', { name: 'Cancel' }).click()
    await aisha.getByRole('alertdialog').getByRole('button', { name: 'Discard changes' }).click()
    await expect(sheet).toBeHidden()
  }
  await changeKeys(key('rotated'))
  await expect(sheet).toContainText('Same Paystack account: buyers keep their accounts.')
  await drop()
  await changeKeys(key('other'))
  await expect(sheet).toContainText(
    "A different Paystack account: 5 buyers' accounts will be replaced. Letters already sent show the old numbers.",
  )
  await drop()
  await expect(menu).toBeVisible()

  // ⋯ Change settlement account: unchanged is off, then Why?, then it waits for the Owner.
  await menu.click()
  await aisha.getByRole('menuitem', { name: 'Change settlement account' }).click()
  const settle = aisha.getByRole('dialog', { name: 'Change settlement account' })
  const submit = settle.getByRole('button', { name: 'Send for approval' })
  await expect(submit).toHaveAttribute('aria-disabled', 'true')
  await settle.getByRole('button', { name: 'Cancel' }).click()
  await expect(settle).toBeHidden()
  await menu.click()
  await aisha.getByRole('menuitem', { name: 'Change settlement account' }).click()
  const select = settle.getByLabel('Settles to')
  const zenith = await select.locator('option', { hasText: '5670' }).getAttribute('value')
  await select.selectOption(zenith ?? '')
  await submit.click()
  await expect(settle.getByLabel('Why?')).toBeFocused()
  await expect(settle.getByLabel('Why?')).toHaveAttribute('aria-invalid', 'true')
  await settle.getByLabel('Why?').fill('Payouts moved to Zenith')
  await fits(aisha, settle)
  await submit.click()
  await expect(toast(aisha, 'Sent for approval')).toBeVisible()
  await expect(settle).toBeHidden()
  // Focus is back on ⋯, and the card says what waits (designer 1).
  await expect(menu).toBeFocused()
  await expect(vg).toContainText(
    'New settlement account Zenith Bank ··5670 · Waiting for approval by Olumide Bankole',
  )
  // Asking again is refused up front while one waits.
  await menu.click()
  await aisha.getByRole('menuitem', { name: 'Change settlement account' }).click()
  await expect(settle.getByRole('alert')).toContainText('already waiting for approval')
  await expect(settle.getByLabel('Why?')).toHaveCount(0)
  await expect(submit).toHaveAttribute('aria-disabled', 'true')
  await settle.getByRole('button', { name: 'Close' }).click()

  await olumide.goto('/approvals')
  await olumide.getByRole('link', { name: /Change Paystack's settlement account/ }).click()
  await olumide.getByRole('button', { name: 'Approve settlement account' }).click()
  const change = olumide.getByRole('alertdialog')
  await expect(change).not.toContainText("Paystack, the company's payment processor")
  await change.getByRole('button', { name: 'Approve settlement account' }).click()
  await expect(change).toBeHidden()
  await openIntegrations(aisha)
  await expect(vg).toContainText('Zenith Bank ··5670')
})

test('after approval: the settlement change, then Disconnect and Connect again', async ({
  signIn,
  fixture,
}) => {
  const { victoria } = fixture.entities
  const olumide = await signIn('owner')
  // The only owner connects at once, confirming the notice themselves.
  await openIntegrations(olumide)
  const vg = card(olumide, victoria.name)
  await vg.getByRole('button', { name: 'Connect Paystack' }).click()
  const sheet = connectSheet(olumide)
  await testKeyIn(olumide, key(), '6789')
  await sheet.getByRole('button', { name: 'Connect Paystack' }).click()
  const notice = olumide.getByRole('alertdialog', {
    name: `Connect Paystack for ${victoria.name}?`,
  })
  await expect(notice).toContainText('Nobody else can approve this')
  await fits(olumide, notice)
  await notice.getByRole('button', { name: 'Cancel' }).click()
  await expect(notice).toBeHidden()
  await expect(sheet.getByText('Test key ••••a91c works.')).toBeVisible()
  await sheet.getByRole('button', { name: 'Connect Paystack' }).click()
  await notice.getByRole('button', { name: 'Connect Paystack' }).click()
  await expect(toast(olumide, `Connected Paystack for ${victoria.name}`)).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(vg.getByText('Connected', { exact: true })).toBeVisible()
  await expect(vg).toContainText('4 of 5 have their own account', { timeout: 30_000 })

  // For someone who may edit contacts, the fix link opens the buyer's edit sheet.
  await vg.getByRole('button', { name: 'Show' }).click()
  await panel(olumide).getByRole('link', { name: 'Add phone' }).click()
  await expect(olumide.getByRole('dialog').getByLabel(/Phone/).first()).toBeVisible()
  await openIntegrations(olumide)

  const menu = vg.getByRole('button', { name: `Paystack actions for ${victoria.name}` })
  await menu.click()
  await olumide.getByRole('menuitem', { name: 'Change settlement account' }).click()
  const settle = olumide.getByRole('dialog', { name: 'Change settlement account' })
  const select = settle.getByLabel('Settles to')
  const zenith = await select.locator('option', { hasText: '5670' }).getAttribute('value')
  await select.selectOption(zenith ?? '')
  await expect(settle.getByLabel('Why?')).toHaveCount(0)
  await settle.getByRole('button', { name: 'Change account' }).click()
  await expect(toast(olumide, 'Settlement account changed to Zenith Bank ··5670')).toBeVisible()
  await expect(vg).toContainText('Zenith Bank ··5670')

  // Disconnect: Cancel keeps it, confirm ends it.
  const disconnect = olumide.getByRole('alertdialog', {
    name: `Disconnect Paystack for ${victoria.name}?`,
  })
  await menu.click()
  await olumide.getByRole('menuitem', { name: 'Disconnect' }).click()
  await fits(olumide, disconnect)
  await disconnect.getByRole('button', { name: 'Cancel' }).click()
  await expect(disconnect).toBeHidden()
  await expect(olumide).not.toHaveURL(/sheet=/)
  await expect(menu).toBeFocused()
  await menu.click()
  await olumide.getByRole('menuitem', { name: 'Disconnect' }).click()
  await disconnect.getByRole('button', { name: 'Disconnect Paystack' }).click()
  await expect(toast(olumide, `Paystack disconnected for ${victoria.name}`)).toBeVisible()
  await expect(vg.getByText('Disconnected', { exact: true })).toBeVisible()
  await expect(vg.getByRole('button', { name: 'Connect again' })).toBeFocused()
  await expect(vg).toContainText('Accounts buyers already have keep working.')
  await expect(vg).toContainText(/Disconnected on \d{1,2} \w{3} \d{4} by Olumide Bankole/)
  await expect(menu).toHaveCount(0)
  await fits(olumide)
  await olumide.goto(`/sales/subscriptions/${fixture.paystack.sales['Adaeze Okonkwo']}`)
  await expect(olumide.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(olumide.getByText('Pay by transfer')).toHaveCount(0)

  await openIntegrations(olumide)
  await vg.getByRole('button', { name: 'Connect again' }).click()
  await testKeyIn(olumide, key(), '6789')
  await expect(sheet).toContainText('Same Paystack account: buyers keep their accounts.')
  await sheet.getByRole('button', { name: 'Connect Paystack' }).click()
  await notice.getByRole('button', { name: 'Connect Paystack' }).click()
  await expect(vg.getByText('Connected', { exact: true })).toBeVisible()
})

test('flagged cards and the panel with many buyers: paging, Try again, Try all again', async ({
  signIn,
  fixture,
}) => {
  const { victoria } = fixture.entities
  const olumide = await signIn('owner')
  await openIntegrations(olumide)
  const vg = card(olumide, victoria.name)
  await vg.getByRole('button', { name: 'Connect Paystack' }).click()
  // The fake refuses the fourth account: Paystack's limit.
  await testKeyIn(olumide, key('limit3'), '6789')
  const sheet = connectSheet(olumide)
  await sheet.getByRole('button', { name: 'Connect Paystack' }).click()
  await olumide.getByRole('alertdialog').getByRole('button', { name: 'Connect Paystack' }).click()
  await expect(sheet).toBeHidden()
  await expect(olumide).not.toHaveURL(/sheet=/)
  await expect(async () => {
    await olumide.reload()
    await expect(vg.getByText('Needs attention', { exact: true })).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 40_000 })
  const banner = vg.getByRole('status')
  await expect(banner).toContainText("Paystack's limit of virtual accounts")
  await fits(olumide)
  await banner.getByRole('button', { name: 'Try again' }).click()
  await expect(toast(olumide, /Trying .* again/)).toBeVisible()

  // A refused key: the banner's button opens Change keys.
  await expect(olumide).not.toHaveURL(/sheet=/)
  state(fixture, 'flag', victoria.id, 'key_rejected')
  await olumide.reload()
  await expect(banner).toContainText('Paystack refused the key on 3 Jan 2027. Change keys.')
  await banner.getByRole('button', { name: 'Change keys' }).click()
  await expect(olumide.getByRole('dialog', { name: 'Change keys' })).toBeVisible()
  await olumide.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(olumide.getByRole('dialog')).toHaveCount(0)

  // 27 buyers being set up, 27 who need attention (the run stays stopped by the flag).
  state(fixture, 'crowd', victoria.id, '27', 'failed')
  state(fixture, 'crowd', victoria.id, '27', 'pending')
  await olumide.reload()
  await vg.getByRole('button', { name: 'Show' }).click()
  const p = panel(olumide)
  const rows = p.getByRole('listitem')
  await expect(rows).toHaveCount(25)
  await fits(olumide, p)
  const pages = p.getByRole('navigation')
  await pages.getByRole('button', { name: /next/i }).click()
  await expect(olumide).toHaveURL(/page=2/)
  await expect(rows.first()).toBeVisible()
  await expect(rows).not.toHaveCount(25)
  await pages.getByRole('button', { name: /previous/i }).click()
  await expect(rows).toHaveCount(25)
  await pages.getByRole('button', { name: /next/i }).click()
  // A chip goes back to page 1.
  await p.getByRole('button', { name: /^Being set up/ }).click()
  await expect(olumide).not.toHaveURL(/page=2/)
  await expect(rows).toHaveCount(25)
  await expect(rows.first()).toContainText('Being set up')
  await p.getByRole('button', { name: /^Need attention/ }).click()

  const one = rows.filter({ hasText: 'Zed failed 01' })
  await expect(one).toContainText("Paystack didn't answer after several tries")
  await one.getByRole('button', { name: 'Try again' }).click()
  await expect(toast(olumide, "Trying 1 buyer's account again")).toBeVisible()
  await expect(one).toHaveCount(0)
  await p.getByRole('button', { name: 'Try all again' }).click()
  await expect(toast(olumide, /Trying \d+ buyers' accounts again/)).toBeVisible()
  await expect(rows.filter({ hasText: 'Zed failed' })).toHaveCount(0)

  // The panel couldn't load: Try again brings it back.
  let broken = true
  await olumide.route('**/rpc/paystack/virtualAccounts', (r) =>
    broken ? r.fulfill({ status: 500, contentType: 'application/json', body: '{}' }) : r.fallback(),
  )
  await olumide.reload()
  await expect(p.getByText("Buyers' accounts couldn't load.", { exact: false })).toBeVisible()
  broken = false
  await p.getByRole('button', { name: 'Try again' }).click()
  await expect(p.getByText("Buyers' accounts couldn't load.", { exact: false })).toHaveCount(0)
})

test('⌘K, the checklist row, a missing rule, and who sees what', async ({ signIn, fixture }) => {
  const { victoria, lekki } = fixture.entities
  const aisha = await signIn('finance')
  await aisha.goto('/')
  await aisha.getByRole('button', { name: /Search or run a command/ }).click()
  await aisha.getByRole('option', { name: /^Go to Integrations/ }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Integrations' })).toBeVisible()
  await aisha.goto('/')
  await runCommand(aisha, 'Connect Paystack')
  // It opens the first company that can connect.
  await expect(connectSheet(aisha)).toBeVisible()
  await expect(aisha).toHaveURL(/sheet=connect&company=[0-9a-f-]{36}/)
  await aisha.goBack()
  await expect(connectSheet(aisha)).toBeHidden()

  // A company of another organization, or nonsense, opens nothing.
  await openIntegrations(aisha, '?sheet=connect&company=01900000-0000-7000-8000-000000000000')
  await expect(aisha).not.toHaveURL(/sheet=/)
  await expect(aisha.getByRole('dialog')).toHaveCount(0)
  await openIntegrations(aisha, '?panel=accounts&company=01900000-0000-7000-8000-000000000000')
  await expect(aisha).not.toHaveURL(/panel=/)

  // The page couldn't load: Try again.
  let broken = true
  await aisha.route('**/rpc/paystack/companies', (r) =>
    broken ? r.fulfill({ status: 500, contentType: 'application/json', body: '{}' }) : r.fallback(),
  )
  await aisha.reload()
  await expect(aisha.getByText("Integrations couldn't load.", { exact: false })).toBeVisible()
  broken = false
  await aisha.getByRole('button', { name: 'Try again' }).click()
  await expect(card(aisha, victoria.name)).toBeVisible()

  const olumide = await signIn('owner')
  await olumide.goto('/')
  const row = olumide.getByText(/^Connect Paystack for /).first()
  await expect(row).toBeVisible()
  const named = ((await row.textContent()) ?? '')
    .replace('Connect Paystack for ', '')
    .replace(/,.*$/, '')
  await olumide.getByRole('link', { name: 'Connect', exact: true }).click()
  await expect(connectSheet(olumide)).toContainText(named)
  await fits(olumide, connectSheet(olumide))

  // With no approval rule, the request is refused in words.
  state(fixture, 'no-rule')
  await openIntegrations(aisha)
  await card(aisha, lekki.name).getByRole('button', { name: 'Connect Paystack' }).click()
  await testKeyIn(aisha, key())
  const sheet = connectSheet(aisha)
  await expect(sheet.getByText('Test key ••••a91c works.')).toBeVisible()
  // The button stays off and the engine's words say why.
  await expect(sheet.getByRole('button', { name: 'Send for approval' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await expect(sheet).toContainText(/approval rule/i)

  const viewer = await signIn('viewer')
  await openIntegrations(viewer)
  await expect(viewer.getByRole('region', { name: 'Paystack' })).toHaveCount(4)
  await expect(viewer.getByRole('button', { name: /Connect Paystack|Cancel request/ })).toHaveCount(
    0,
  )
  await openIntegrations(viewer, `?sheet=connect&company=${victoria.id}`)
  await expect(viewer).not.toHaveURL(/sheet=/)
  await expect(viewer.getByRole('dialog')).toHaveCount(0)

  const limited = await signIn('oneCompany')
  await openIntegrations(limited)
  await expect(limited.getByRole('region', { name: 'Paystack' })).toHaveCount(1)
  await expect(card(limited, lekki.name)).toBeVisible()
  await openIntegrations(limited, `?sheet=connect&company=${victoria.id}`)
  await expect(limited).not.toHaveURL(/sheet=/)

  const grace = await signIn('sales')
  await grace.goto('/settings/integrations')
  await expect(grace.getByRole('heading', { level: 1, name: 'Integrations' })).toHaveCount(0)
})
