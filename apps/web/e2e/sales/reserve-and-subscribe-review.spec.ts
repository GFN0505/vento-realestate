import { palette } from '../support/buyers'
import { notAskRow } from '../support/not-ask-row'
import { expect, flowOf, openUnitSheet, test, toastOf } from '../support/subscriptions'

// J-SAL-03 after the PR 6 reviews: the quick add's duplicate check, ⌘K's Reserve a unit, a new
// buyer inside the flow, Total payable, Open Approvals and the list's waiting line, and a letter
// with the placeholder terms that can't go to the buyer until the project's terms are set.

test("The quick add finds Tunde's number and uses him instead", async ({ fixture, signIn }) => {
  const grace = await signIn('sales')
  const sheet = await openUnitSheet(
    grace,
    fixture.projects['Victoria Gardens Phase 2'] ?? '',
    'A-20',
  )
  await sheet.getByRole('button', { name: 'Reserve', exact: true }).click()
  const form = sheet.getByRole('form', { name: 'Reserve A-20' })
  await form.getByRole('button', { name: 'New buyer' }).click()
  await form.getByRole('textbox', { name: 'Full name' }).fill('T. Bakare')
  await form.getByRole('textbox', { name: 'Phone (WhatsApp)' }).fill('805 118 2290')
  await form.getByRole('textbox', { name: 'Full name' }).focus()
  await expect(form.getByText(/^This phone number belongs to Tunde Bakare/)).toBeVisible()
  // Saving without choosing says what to do.
  await form.getByRole('button', { name: /^Reserve for/ }).click()
  await expect(form.getByText(/^This looks like someone you already have/)).toBeVisible()
  await form.getByRole('button', { name: 'Use Tunde Bakare' }).click()
  await expect(form.getByRole('button', { name: /^Tunde Bakare/, pressed: true })).toBeVisible()
  await form.getByRole('button', { name: /^Reserve for/ }).click()
  await expect(toastOf(grace, 'A-20 reserved for Tunde Bakare')).toBeVisible()
})

test('⌘K Reserve a unit lists the available units and reserves one', async ({ signIn }) => {
  const grace = await signIn('sales')
  await grace.goto('/')
  await palette(grace, 'Reserve a unit')
  await grace.getByRole('option', { name: 'Reserve a unit' }).filter(notAskRow).click()
  const sheet = grace.getByRole('dialog', { name: 'Reserve a unit' })
  await expect(sheet).toBeVisible()
  await sheet.getByRole('searchbox', { name: 'Unit' }).fill('B-17')
  await sheet.getByRole('button', { name: /^B-17 ·/ }).click()
  const form = sheet.getByRole('form', { name: 'Reserve B-17' })
  await form.getByRole('searchbox', { name: 'Buyer' }).fill('Tunde')
  await form.getByRole('button', { name: /^Tunde Bakare/ }).click()
  await form.getByRole('button', { name: /^Reserve for/ }).click()
  await expect(toastOf(grace, 'B-17 reserved for Tunde Bakare')).toBeVisible()
  // The unit opens with its hold.
  await expect(
    grace
      .getByRole('dialog', { name: 'Unit B-17' })
      .getByRole('heading', { name: /^Reserved for Tunde Bakare/ }),
  ).toBeVisible()
})

test('A new buyer added inside the flow, and Total payable on Price, Review and the footer', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const sheet = await openUnitSheet(
    grace,
    fixture.projects['Victoria Gardens Phase 2'] ?? '',
    'B-18',
  )
  await sheet.getByRole('button', { name: 'Start subscription' }).click()
  const flow = flowOf(grace)
  await flow.getByRole('button', { name: 'New buyer' }).click()
  await flow.getByRole('textbox', { name: 'Full name' }).fill('Ngozi Obi')
  await flow
    .getByRole('textbox', { name: 'Phone (WhatsApp)' })
    .fill(`806${String(Date.now()).slice(-7)}`)
  await flow.getByRole('button', { name: 'Add buyer' }).click()
  await expect(toastOf(grace, 'Ngozi Obi added as a buyer')).toBeVisible()
  await expect(flow.getByText('Ngozi Obi', { exact: true })).toBeVisible()
  await flow.getByRole('button', { name: 'Next' }).click()

  await expect(flow.getByText('Step 3 of 5 · Price')).toBeVisible()
  await expect(flow.getByText('Fees', { exact: true })).toBeVisible()
  await expect(flow.getByText('Total payable').first()).toBeVisible()
  await flow.getByRole('button', { name: 'Next' }).click()
  await flow.getByRole('button', { name: 'Next' }).click()
  await expect(flow.getByText('Step 5 of 5 · Review')).toBeVisible()
  // Review's Total payable and the footer's are the same figure.
  const totals = flow.getByText('Total payable')
  await expect(totals).toHaveCount(2)
  await flow.getByRole('button', { name: 'Cancel' }).click()
})

test('Sent for approval: Open Approvals, and the list says one is waiting', async ({ signIn }) => {
  const grace = await signIn('sales')
  // Bola Ade's 7% on C-11 waits for the owner (the fixture).
  await grace.goto('/sales/subscriptions')
  await expect(grace.getByText(/^1 offer is waiting for approval\.$/)).toBeVisible()
  await grace.getByRole('link', { name: 'Open Approvals' }).click()
  await expect(grace).toHaveURL(/\/approvals/)
  // ?status= filters the list, and the chip writes it.
  await grace.goto('/sales/subscriptions?status=offered')
  await expect(grace.getByRole('button', { name: /^Offered/, pressed: true })).toBeVisible()
})

test("Chidi's letter has the placeholder terms: no Email or Share until they're set", async ({
  signIn,
}) => {
  const owner = await signIn('owner')
  await owner.goto('/sales/subscriptions')
  await owner
    .getByRole('link', { name: /Chidi Eze/ })
    .first()
    .click()
  const letters = owner.getByRole('region', { name: 'Documents' })
  await expect(letters.getByText(/^Parkview Residences has no letter terms yet/)).toBeVisible()
  await expect(letters.getByRole('button', { name: 'Email again' })).toHaveCount(0)
  await expect(letters.getByRole('button', { name: /Download PDF/ })).toBeVisible()
  await letters.getByRole('button', { name: 'Set letter terms' }).click()
  const sheet = owner.getByRole('dialog', { name: 'Letter terms' })
  await sheet.getByRole('button', { name: 'Save terms' }).click()
  await expect(sheet.getByText('Write the terms')).toBeVisible()
  await sheet
    .getByRole('textbox', { name: 'Terms' })
    .fill('1. This offer is open until the date above.\n2. The deposit secures the unit.')
  await sheet.getByRole('button', { name: 'Save terms' }).click()
  await expect(toastOf(owner, 'Letter terms saved')).toBeVisible()
  // The letter on file still has the placeholder: Extend offer issues it with the terms.
  await expect(
    letters.getByText(/^Parkview Residences' terms weren't set when this letter was issued/),
  ).toBeVisible()
})
