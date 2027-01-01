import {
  card,
  clipboard,
  connectSheet,
  expect,
  fits,
  openIntegrations,
  type PaystackFixture,
  panel,
  state,
  test,
  testKeyIn,
  toast,
} from '../support/paystack'

// J-FIN-02 step 1 (Finance slice 11): Aisha (Finance) connects Victoria Gardens to Paystack with a
// test key and sends it for approval; Olumide (Owner) approves, confirming buyers were told. The
// gateway shows on Bank accounts, buyers with open naira sales get their own account (one needs a
// phone first), it leads new statements with the processor note, and issued letters stay as they
// were. A buyer's first sale after that gets an account from the sweep; their first letter shows
// the bank accounts (plan §13 Q3). Every other control on these screens: paystack-click.spec.ts.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

// Either heading: "Or use your own account for payments" (B1, after the bank accounts) on new
// documents, "Your own account for payments" on ones issued before.
const OWN = 'own account for payments'
const NOTE =
  'Paystack, our payment processor, holds your name, email and phone to run this account.'

// Assembled at run time: the repo is public, and push protection blocks key-shaped literals.
const testKey = ['sk', 'test', `journey${'0'.repeat(24)}a91c`].join('_')

type Words = { statement: string; letters: string[] }
const words = (fixture: PaystackFixture, saleId: string | undefined) =>
  state(fixture, 'documents', saleId ?? '') as unknown as Words

test('Aisha connects Victoria Gardens, Olumide approves, and buyers get their own accounts', async ({
  signIn,
  fixture,
}) => {
  const { victoria } = fixture.entities
  const adaezeSale = fixture.paystack.sales['Adaeze Okonkwo']
  const before = words(fixture, adaezeSale)
  expect(before.letters.length).toBeGreaterThan(0)
  expect(before.statement).not.toContain(OWN)

  // 1. Aisha tests the key and sends it for approval.
  const aisha = await signIn('finance')
  await openIntegrations(aisha)
  const vg = card(aisha, victoria.name)
  await vg.getByRole('button', { name: 'Connect Paystack' }).click()
  const sheet = connectSheet(aisha)
  await testKeyIn(aisha, testKey, '6789')
  await expect(sheet.getByText('Test key ••••a91c works.')).toBeVisible()
  await expect(sheet.getByRole('status')).toContainText(
    'Buyers can get their own accounts at Test Bank. 5 buyers with open naira sales will get one.',
  )
  await expect(sheet.getByRole('status')).toContainText('Settles to Wema Bank ··6789')
  await fits(aisha, sheet)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  const why = aisha.getByRole('dialog').filter({ has: aisha.getByLabel('Why?') })
  await why.getByLabel('Why?').fill('Buyers want to pay by transfer')
  await why.getByRole('button', { name: /^Send/ }).click()
  await expect(toast(aisha, 'Sent for approval')).toBeVisible()
  await expect(vg.getByText('Waiting for approval by Olumide Bankole')).toBeVisible()
  await vg.getByRole('button', { name: 'Copy webhook address' }).click()
  expect(await clipboard(aisha)).toMatch(/\/api\/webhooks\/paystack\/[0-9a-f-]{36}$/)
  await fits(aisha)

  // 2. Olumide approves in the inbox, confirming buyers were told.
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
  await confirm.getByRole('button', { name: 'Approve connection' }).click()
  await expect(toast(olumide, `Connect Paystack · ${victoria.name} approved`)).toBeVisible()

  // 3. Connected: four buyers have an account, Halima needs a phone Paystack can take.
  await openIntegrations(aisha)
  await expect(vg.getByText('Connected', { exact: true })).toBeVisible()
  await expect(vg).toContainText('4 of 5 have their own account · 1 needs attention', {
    timeout: 30_000,
  })
  await vg.getByRole('button', { name: 'Show' }).click()
  const attention = panel(aisha).getByRole('listitem')
  await expect(attention).toHaveCount(1)
  await expect(attention).toContainText('Halima Sani')
  await expect(attention).toContainText('No phone number')
  await panel(aisha).getByRole('button', { name: 'Close' }).click()

  // 4. The gateway is on Bank accounts, never in Record receipt's Into account.
  await aisha.goto('/finance/bank-accounts')
  await expect(aisha.getByText(`Paystack · ${victoria.name}`)).toBeVisible()
  await fits(aisha)
  await aisha.goto(`/sales/subscriptions/${adaezeSale}`)
  await aisha.getByRole('button', { name: 'Record receipt' }).click()
  const into = aisha.getByRole('dialog', { name: 'Record receipt' }).getByLabel('Into account')
  await expect(into.locator('option', { hasText: 'Wema Bank' })).toHaveCount(1)
  await expect(into.locator('option', { hasText: 'Paystack' })).toHaveCount(0)
  await aisha.keyboard.press('Escape')

  // 5. Adaeze's sale page shows her account, her new statement lists it after the bank's; her
  // letter is as issued.
  await aisha.goto(`/sales/subscriptions/${adaezeSale}`)
  await expect(aisha.getByText('Pay by transfer')).toBeVisible()
  const line = aisha.getByText(/^Test Bank · 99\d{8} · VENTO\/ADAEZE OKONKWO$/)
  await expect(line).toBeVisible()
  const number = /99\d{8}/.exec((await line.textContent()) ?? '')?.[0] ?? ''
  await fits(aisha)
  const download = aisha.waitForEvent('download')
  await aisha.getByRole('button', { name: 'Statement' }).click()
  await aisha.getByRole('menuitem', { name: 'Download PDF' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/)
  const after = words(fixture, adaezeSale)
  expect(after.statement).toContain(`${OWN}`)
  expect(after.statement).toContain(number)
  expect(after.statement).toContain(NOTE)
  // B1 (decision 0091): the bank accounts lead; her own account follows them.
  expect(after.statement).toContain('Or use your own account for payments')
  expect(after.statement).not.toContain('Or pay to')
  expect(after.letters).toEqual(before.letters)

  // 6. A new buyer: their first letter shows the bank accounts; the sweep gives them an account.
  const { subscriptionId } = state(fixture, 'new-sale') as unknown as { subscriptionId: string }
  const first = words(fixture, subscriptionId)
  expect(first.letters).toHaveLength(1)
  expect(first.letters[0]).not.toContain(OWN)
  expect(first.letters[0]).toContain('Wema Bank')
  await aisha.goto(`/sales/subscriptions/${subscriptionId}`)
  await expect(aisha.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(aisha.getByText('Pay by transfer')).toHaveCount(0)
  expect(state(fixture, 'sweep')).toMatchObject({ queued: 1, assigned: 1 })
  await aisha.reload()
  await expect(aisha.getByText(/^Test Bank · 99\d{8} · VENTO\/OBINNA UZOR$/)).toBeVisible()
  const later = words(fixture, subscriptionId)
  expect(later.statement).toContain(OWN)
  expect(later.statement).toContain(NOTE)
  expect(later.letters).toEqual(first.letters)
  await openIntegrations(aisha)
  await expect(vg).toContainText('5 of 6 have their own account · 1 needs attention')
})
