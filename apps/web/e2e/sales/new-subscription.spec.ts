import { expect, flowOf, openUnitSheet, test, toastOf } from '../support/subscriptions'

// J-SAL-03 (docs/journeys/04-sales.md): Grace sells a unit through the stepped sheet (Unit, Buyer,
// Price, Plan, Review), gets the done panel and the subscription's page; a discount above the
// limit goes for approval with a reason; the list, a buyer's page and Extend offer.

test('Grace sells A-17 to Tunde on the default plan and opens the subscription', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const sheet = await openUnitSheet(
    grace,
    fixture.projects['Victoria Gardens Phase 2'] ?? '',
    'A-17',
  )
  await sheet.getByRole('button', { name: 'Start subscription' }).click()

  const flow = flowOf(grace)
  await expect(flow).toBeVisible()
  await expect(flow.getByText('Step 2 of 5 · Buyer')).toBeVisible()
  await flow.getByRole('button', { name: 'Next' }).click()
  await expect(flow.getByText('Choose the buyer')).toBeVisible()
  await flow.getByRole('searchbox', { name: 'Buyer' }).fill('Tunde')
  await flow.getByRole('button', { name: /^Tunde Bakare/ }).click()
  await expect(flow.getByText(/^KYC verified/)).toBeVisible()
  await flow.getByRole('button', { name: 'Next' }).click()

  await expect(flow.getByText('Step 3 of 5 · Price')).toBeVisible()
  await expect(flow.getByText('List price')).toBeVisible()
  await flow.getByRole('button', { name: 'Next' }).click()

  await expect(flow.getByText('Step 4 of 5 · Plan')).toBeVisible()
  // The project's default plan is picked.
  await expect(flow.getByRole('button', { name: /months .*deposit/, pressed: true })).toBeVisible()
  await expect(flow.getByRole('heading', { name: /^Schedule · \d+ payments$/ })).toBeVisible()
  await flow.getByRole('button', { name: 'Next' }).click()

  await expect(flow.getByText('Step 5 of 5 · Review')).toBeVisible()
  await expect(flow.getByText('Contract price')).toBeVisible()
  // Edit goes back to the step, its values kept.
  await flow.getByRole('button', { name: 'Edit plan' }).click()
  await expect(flow.getByText('Step 4 of 5 · Plan')).toBeVisible()
  await flow.getByRole('button', { name: 'Next' }).click()
  await flow.getByRole('button', { name: 'Create subscription' }).click()

  await expect(flow.getByRole('heading', { name: /^SUB-\d+ created$/ })).toBeVisible()
  await expect(
    flow.getByText(
      /^A-17 is reserved for Tunde Bakare until .* The deposit of ₦[\d,.]+ is due by then\.$/,
    ),
  ).toBeVisible()
  await flow.getByRole('link', { name: 'Open subscription' }).click()
  await expect(grace.getByRole('heading', { level: 1, name: /^SUB-\d+$/ })).toBeVisible()
  await expect(grace.getByRole('heading', { name: 'Documents' })).toBeVisible()
  await expect(grace.getByText(/Tunde Bakare/).first()).toBeVisible()
})

test('A 7% discount goes for approval with a reason', async ({ fixture, signIn }) => {
  const grace = await signIn('sales')
  const sheet = await openUnitSheet(
    grace,
    fixture.projects['Victoria Gardens Phase 2'] ?? '',
    'A-18',
  )
  await sheet.getByRole('button', { name: 'Start subscription' }).click()
  const flow = flowOf(grace)
  await flow.getByRole('searchbox', { name: 'Buyer' }).fill('Tunde')
  await flow.getByRole('button', { name: /^Tunde Bakare/ }).click()
  await flow.getByRole('button', { name: 'Next' }).click()

  await flow.getByRole('button', { name: 'Add a discount' }).click()
  await expect(flow.getByText('Up to 5% needs no approval.')).toBeVisible()
  await flow.getByRole('textbox', { name: 'Discount in %' }).fill('7')
  await expect(flow.getByText(/off · 7% · needs approval$/)).toBeVisible()
  await flow.getByRole('button', { name: 'Next' }).click()
  await expect(
    flow.getByRole('paragraph').filter({ hasText: /^Choose a reason for the discount$/ }),
  ).toBeVisible()
  await flow
    .getByRole('combobox', { name: 'Choose a reason for the discount' })
    .selectOption({ index: 1 })
  await flow.getByRole('button', { name: 'Next' }).click()
  await flow.getByRole('button', { name: 'Next' }).click()

  await flow.getByRole('button', { name: 'Send for approval' }).click()
  await expect(flow.getByText('Tell the approver why.')).toBeVisible()
  await flow.getByRole('textbox', { name: 'Why? (for the approver)' }).fill('Second unit this year')
  await flow.getByRole('button', { name: 'Send for approval' }).click()
  await expect(flow.getByText(/A-18 stays held for Tunde Bakare while .* decides\./)).toBeVisible()
  await flow.getByRole('button', { name: 'Done' }).click()
  await expect(flow).toBeHidden()
})

test("The list, Chidi's pounds, and Extend offer on Adaeze's", async ({ signIn }) => {
  const grace = await signIn('sales')
  await grace.goto('/sales/subscriptions')
  const chidi = grace.getByRole('link', { name: /Chidi Eze/ }).first()
  await expect(chidi).toBeVisible()
  await expect(grace.getByText(/£[\d,.]+/).first()).toBeVisible()

  await grace
    .getByRole('link', { name: /Adaeze Okonkwo/ })
    .first()
    .click()
  await expect(grace.getByRole('heading', { level: 1, name: /^SUB-/ })).toBeVisible()
  await grace.getByRole('button', { name: 'Extend offer' }).click()
  const extend = grace.getByRole('dialog', { name: 'Extend offer' })
  await expect(extend).toBeVisible()
  await extend.getByRole('textbox', { name: /Why/ }).fill('Buyer travelling, pays on return')
  await extend.getByRole('button', { name: /^Extend/ }).click()
  await expect(toastOf(grace, /^Offer extended to /)).toBeVisible()
})

test("Start subscription from a buyer's page picks the unit first", async ({ signIn }) => {
  const grace = await signIn('sales')
  await grace.goto('/sales/buyers')
  await grace
    .getByRole('link', { name: /^Adaeze Okonkwo/ })
    .first()
    .click()
  await expect(grace.getByRole('heading', { level: 1, name: 'Adaeze Okonkwo' })).toBeVisible()
  // Her offer on A-14 is under Relationships.
  await expect(
    grace.getByRole('region', { name: 'Relationships' }).getByRole('link', { name: /^SUB-/ }),
  ).toBeVisible()
  await grace.getByRole('button', { name: 'Start subscription' }).click()
  const flow = flowOf(grace)
  await expect(flow.getByText('Step 1 of 5 · Unit')).toBeVisible()
  await flow.getByRole('searchbox', { name: 'Unit' }).fill('A-19')
  await flow.getByRole('button', { name: /^A-19 ·/ }).click()
  await expect(flow.getByText(/^Unit A-19 ·/)).toBeVisible()
  await flow.getByRole('button', { name: 'Next' }).click()
  await expect(flow.getByText('Adaeze Okonkwo')).toBeVisible()
})
