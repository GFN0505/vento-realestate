import { BUYERS, buyerLink, openBuyer, palette, sheetOf } from '../support/buyers'
import { api, contactIdOf, expect, setRoleOf, test } from '../support/buyers-click'
import { notAskRow } from '../support/not-ask-row'

// Click-through as people with less than Grace: no Compliance view (no KYC anywhere), Compliance
// view only (masked details, no scans, no actions), and ⌘K for each. 375 px on the mobile
// project, 1280 px on desktop. Roles are set in the fixture's own organization.

test.setTimeout(240_000)
// A click that can't land (covered, off screen) fails in 20 seconds with its reason, not at the end.
test.use({ actionTimeout: 20_000 })

test('Without Compliance view there is no KYC: no chips, no column, no card, no sheet, no activity', async ({
  fixture,
  signInAt,
}) => {
  // Facility: Sales view, Compliance none.
  setRoleOf(fixture.members.finance.email, 'facility')
  const kunle = await signInAt('finance')
  await kunle.goto('/sales/buyers')
  await expect(kunle.getByRole('heading', { name: 'Buyers', level: 1 })).toBeVisible()
  await expect(buyerLink(kunle, BUYERS.ifeoma)).toBeVisible()
  for (const chip of ['Pending verification', 'Flagged', 'Verified', 'Expired ID'])
    await expect(kunle.getByRole('button', { name: chip, exact: true })).toHaveCount(0)
  await expect(kunle.getByText(/pending verification|flagged|Not collected/i)).toHaveCount(0)
  await expect(kunle.getByRole('columnheader', { name: 'KYC' })).toHaveCount(0)
  await expect(kunle.getByRole('button', { name: 'Add buyer' }).first()).toHaveCount(0)

  // A link to a KYC filter shows no KYC either.
  await kunle.goto('/sales/buyers?kyc=pending')
  await expect(kunle.getByText('Pending verification')).toHaveCount(0)

  const id = await (async () => {
    await kunle.goto('/sales/buyers')
    return contactIdOf(kunle, BUYERS.ifeoma)
  })()
  await openBuyer(kunle, BUYERS.ifeoma)
  await expect(kunle.getByRole('region', { name: 'KYC' })).toHaveCount(0)
  await expect(kunle.getByRole('heading', { name: 'KYC' })).toHaveCount(0)
  await expect(kunle.getByText(/Passport|•••••|Pending verification/)).toHaveCount(0)
  await expect(kunle.getByText(/KYC/)).toHaveCount(0)
  await kunle.goto(`/contacts/${id}?sheet=kyc`)
  await expect(kunle.getByRole('dialog')).toHaveCount(0)
  await kunle.goto(`/contacts/${id}?sheet=verify`)
  await expect(kunle.getByRole('alertdialog')).toHaveCount(0)

  // The server says no too, and the filter says why.
  await expect(api(kunle, 'sales/kyc/get', { contactId: id })).rejects.toThrow()
  await expect(
    api(kunle, 'sales/buyers/list', { page: 1, pageSize: 20, kyc: 'pending' }),
  ).rejects.toThrow(/kyc_not_visible|KYC/)
})

test('With Compliance view only the ID shows masked, there are no scans to open and no KYC actions', async ({
  fixture,
  signInAt,
}) => {
  const kunle = await signInAt('pm')
  await openBuyer(kunle, BUYERS.chidi)
  const card = kunle.getByRole('region', { name: 'KYC' })
  await expect(card.getByText('Verified', { exact: true })).toBeVisible()
  await expect(card.getByText(/^Passport •••••4921/)).toBeVisible()
  for (const name of ['Edit KYC', 'Add KYC', 'Verify KYC', 'Flag', 'Download id scan'])
    await expect(kunle.getByRole('button', { name })).toHaveCount(0)
  await expect(card.getByRole('button')).toHaveCount(0)
  await expect(kunle.getByRole('button', { name: 'Edit buyer' })).toHaveCount(0)
  await expect(kunle.getByRole('button', { name: 'More actions' })).toHaveCount(0)

  // A pending one: no Verify (not even disabled), no Flag.
  await openBuyer(kunle, BUYERS.ifeoma)
  await expect(kunle.getByRole('button', { name: 'Verify KYC' })).toHaveCount(0)
  await expect(kunle.getByRole('button', { name: 'Flag' })).toHaveCount(0)
  const id = await kunle.evaluate(() => location.pathname.split('/').pop() ?? '')
  for (const sheet of ['kyc', 'verify', 'flag']) await kunle.goto(`/contacts/${id}?sheet=${sheet}`)
  await expect(kunle.getByRole('dialog')).toHaveCount(0)
  await expect(kunle.getByRole('alertdialog')).toHaveCount(0)

  // The server refuses the scan link and every write.
  const kyc = await api<{ version: number; idScan: { fileId: string } | null }>(
    kunle,
    'sales/kyc/get',
    { contactId: id },
  )
  await expect(
    api(kunle, 'sales/kyc/fileLink', { contactId: id, fileId: kyc.idScan?.fileId ?? '' }),
  ).rejects.toThrow()
  await expect(
    api(kunle, 'sales/kyc/save', { contactId: id, expectedVersion: kyc.version, occupation: 'X' }),
  ).rejects.toThrow()
  expect(fixture.organizationId).toBeTruthy()
})

test('With Sales view only there is no Add buyer anywhere, and ?sheet=add opens nothing', async ({
  signInAt,
}) => {
  const kunle = await signInAt('pm')
  await kunle.goto('/sales/buyers')
  await expect(buyerLink(kunle, BUYERS.chidi)).toBeVisible()
  await expect(kunle.getByRole('button', { name: 'Add buyer' })).toHaveCount(0)
  await kunle.goto('/sales/buyers?sheet=add')
  await expect(sheetOf(kunle, 'Add buyer')).toHaveCount(0)
  await kunle.goto('/')
  await palette(kunle, 'Add buyer')
  await expect(kunle.getByRole('option', { name: 'Add buyer' }).filter(notAskRow)).toHaveCount(0)
  await kunle.getByPlaceholder('Type a page or action').fill('Go to Buyers')
  await expect(kunle.getByRole('option', { name: 'Go to Buyers' }).filter(notAskRow)).toBeVisible()
})

test('⌘K: Go to Buyers, Go to Contacts, Add buyer, and buyers found by name, phone and email, with the keyboard only', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await grace.goto('/')
  await palette(grace, 'Go to Buyers')
  // The command typed in full is the first one offered, so Enter does what was asked.
  await expect(grace.getByRole('option').first()).toHaveText('Go to Buyers')
  await grace.keyboard.press('Enter')
  await expect(grace.getByRole('heading', { name: 'Buyers', level: 1 })).toBeVisible()

  await palette(grace, 'Go to Contacts')
  await grace.getByRole('option', { name: 'Go to Contacts' }).filter(notAskRow).click()
  await expect(grace.getByRole('heading', { name: 'Contacts', level: 1 })).toBeVisible()

  await palette(grace, 'Add buyer')
  await grace.keyboard.press('Enter')
  await expect(sheetOf(grace, 'Add buyer')).toBeVisible()
  await grace.keyboard.press('Escape')

  // By name, phone digits and email; ID numbers are never searched.
  await grace.goto('/')
  await palette(grace, 'Tunde')
  await expect(grace.getByRole('option', { name: 'Tunde Bakare' }).filter(notAskRow)).toBeVisible()
  await grace.getByPlaceholder('Type a page or action').fill('0805 118')
  await expect(grace.getByRole('option', { name: 'Tunde Bakare' }).filter(notAskRow)).toBeVisible()
  await grace.getByPlaceholder('Type a page or action').fill('adaeze.okonkwo@example.com')
  await expect(
    grace.getByRole('option', { name: 'Adaeze Okonkwo' }).filter(notAskRow),
  ).toBeVisible()
  await grace.getByPlaceholder('Type a page or action').fill('00012343921')
  await expect(grace.getByRole('option', { name: /Adaeze/ }).filter(notAskRow)).toHaveCount(0)
  await grace.getByPlaceholder('Type a page or action').fill('Ifeoma')
  await expect(
    grace.getByRole('option', { name: 'Ifeoma Nnaji · Diaspora · UK' }).filter(notAskRow),
  ).toBeVisible()
  await grace.keyboard.press('Enter')
  await expect(grace.getByRole('heading', { name: BUYERS.ifeoma, level: 1 })).toBeVisible()
})

test('⌘K does not offer a buyer that was archived, and offers no buyers at all to someone without Sales', async ({
  fixture,
  signInAt,
}) => {
  const owner = await signInAt('owner')
  await openBuyer(owner, BUYERS.bola)
  await owner.getByRole('button', { name: 'More actions' }).click()
  await owner.getByRole('menuitem', { name: 'Archive buyer' }).click()
  await expect(owner.getByText('Archived buyer')).toBeVisible()
  await owner.goto('/')
  await palette(owner, 'Bola')
  // The page just visited can still be a recent page; the search must not find the buyer.
  await expect(owner.getByText('Searching buyers…')).toHaveCount(0)
  await expect(owner.getByRole('group', { name: 'Buyers found' })).toHaveCount(0)

  setRoleOf(fixture.members.finance.email, 'hr')
  const funke = await signInAt('finance')
  await funke.goto('/')
  await palette(funke, 'Chidi')
  await expect(funke.getByRole('option', { name: /Chidi Eze/ }).filter(notAskRow)).toHaveCount(0)
  await funke.getByPlaceholder('Type a page or action').fill('Go to Buyers')
  await expect(funke.getByRole('option', { name: 'Go to Buyers' }).filter(notAskRow)).toHaveCount(0)
})
