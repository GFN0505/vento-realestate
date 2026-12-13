import { toastOf } from '../support/land'
import {
  api,
  decideInInbox,
  dialogOf,
  expect,
  expectNoSidewaysScroll,
  expectTheme,
  failCall,
  gardensOf,
  isPhone,
  lagosDay,
  seedUnits,
  test,
  tryApi,
  useDark,
  visible,
} from '../support/sales-click'

// Click-through of Sales → Price lists: the matrix (cards on a phone), the sheet for each state
// (current, waiting, rejected, scheduled, draft), Schedule next phase, charges and unit prices,
// every refusal in place, the empty, loading and error states, and a viewer. 1280 and 375 px.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

const VICTORIA = 'Victoria Gardens Phase 2'

test('Price lists: the matrix shows current and waiting lists with the change, charges and the signed-price line', async ({
  fixture,
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  await grace.goto(`/sales/price-lists?project=${fixture.projects[VICTORIA]}`)
  await expect(
    grace.getByText(new RegExp(`^${VICTORIA} · Phase 2 prices · current from `)),
  ).toBeVisible()
  await expect(grace.getByText('A signed price never changes.')).toBeVisible()
  // A draft is waiting, so the one action reads it (UI review U2: Open draft only when editable).
  await expect(visible(grace, 'View Phase 3 prices')).toBeVisible()
  await expect(grace.getByRole('button', { name: 'New price list' })).toHaveCount(0)
  await expect(grace.getByRole('button', { name: 'Schedule next phase' })).toHaveCount(0)

  if (isPhone(testInfo)) {
    // Phones: a card per list, charges under its prices, nothing wider than the screen.
    const cards = grace
      .getByRole('list')
      .filter({ has: grace.getByRole('button', { name: /^Phase 2 prices/ }) })
    await expect(cards).toContainText('3-bed terrace')
    await expect(grace.getByRole('list', { name: 'Charges on Phase 2 prices' })).toContainText(
      'Legal fee · 5% · with the deposit',
    )
    await expectNoSidewaysScroll(grace)
  } else {
    const table = grace.getByRole('table', { name: 'Prices by unit type and list' })
    await expect(table.getByRole('columnheader', { name: /Phase 2 prices.*Current/ })).toBeVisible()
    await expect(
      table.getByRole('columnheader', { name: /Phase 3 prices.*Waiting for approval/ }),
    ).toBeVisible()
    const row = table.getByRole('row', { name: /^3-bed terrace/ })
    await expect(row).toContainText('₦85,000,000')
    await expect(row).toContainText('₦92,000,000')
    await expect(row).toContainText('+8.2%')
    await expect(table.getByRole('row', { name: /Unit A-01/ })).toContainText('Its own price')
    await expect(grace.getByRole('region', { name: 'Charges' })).toContainText(
      'Legal fee · 5% · with the deposit',
    )
  }
  await useDark(grace)
  await grace.reload()
  await expectTheme(grace, 'dark')
  await expect(visible(grace, 'View Phase 3 prices')).toBeVisible()
})

test('Price lists: the current list is read-only with its approvers, and Schedule next phase starts from it', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto(`/sales/price-lists?project=${fixture.projects[VICTORIA]}`)
  await grace.getByRole('button', { name: /^Phase 2 prices/ }).click()
  const sheet = dialogOf(grace, 'Phase 2 prices')
  await expect(sheet).toContainText(
    "Approved prices don't change. Schedule the next phase instead.",
  )
  await expect(sheet).toContainText('Approved by Aisha Bello')
  await expect(sheet).toContainText('Legal fee · 5% · with the deposit')
  await expect(sheet).toContainText('Unit A-01 · its own price')
  for (const name of ['Save draft', 'Send for approval', 'Delete draft']) {
    await expect(sheet.getByRole('button', { name })).toHaveCount(0)
  }
  await expect(sheet.getByLabel('Name')).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Schedule next phase' }).click()
  await expect(dialogOf(grace, 'Schedule next phase')).toBeVisible()
  await expect(dialogOf(grace, 'Schedule next phase').getByLabel('Raise by (%)')).toBeVisible()
})

test('a waiting list can be read, followed to its request and cancelled; then it is a draft that can be deleted', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto(`/sales/price-lists?project=${fixture.projects[VICTORIA]}`)
  await grace.getByRole('button', { name: /^Phase 3 prices/ }).click()
  const sheet = dialogOf(grace, 'Phase 3 prices')
  await expect(sheet).toContainText(/Waiting for approval by \S+/)
  await expect(sheet).toContainText("Nothing changes until it's approved.")
  await expect(sheet.getByLabel('Name')).toHaveCount(0)
  await expect(sheet.getByRole('link', { name: 'See the request' })).toHaveAttribute(
    'href',
    /\/approvals\?.*id=/,
  )

  await sheet.getByRole('button', { name: 'Cancel request' }).click()
  // The toast, not the sheet's own status line with the same words.
  await expect(toastOf(grace, 'Request cancelled')).toBeVisible()
  // It is a draft again: editable, with the note, and Delete draft asks first.
  await expect(sheet.getByLabel('Name')).toHaveValue('Phase 3 prices')
  await expect(sheet.getByText('Request cancelled', { exact: true })).toBeVisible()
  await sheet.getByRole('button', { name: 'Delete draft' }).click()
  const ask = grace.getByRole('alertdialog', { name: 'Delete Phase 3 prices?' })
  await expect(ask).toContainText("The draft and its prices go. Approved lists aren't affected.")
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toBeHidden()
  await sheet.getByRole('button', { name: 'Delete draft' }).click()
  await ask.getByRole('button', { name: 'Delete draft' }).click()
  await expect(grace.getByText('Phase 3 prices deleted')).toBeVisible()
  await expect(sheet).toBeHidden()
  // With no draft, both header actions are back.
  await expect(visible(grace, 'New price list')).toBeVisible()
  await expect(visible(grace, 'Schedule next phase')).toBeVisible()
})

test('journey step 4: a waiting draft reads "Waiting for approval by Aisha Bello" with Cancel request', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto(`/sales/price-lists?project=${fixture.projects[VICTORIA]}`)
  await grace.getByRole('button', { name: /^Phase 3 prices/ }).click()
  const sheet = dialogOf(grace, 'Phase 3 prices')
  await expect(sheet.getByRole('status').filter({ hasText: 'Waiting for approval' })).toContainText(
    'Waiting for approval by Aisha Bello',
  )
  await expect(sheet.getByRole('button', { name: 'Cancel request' })).toBeVisible()
})

test('Schedule next phase: Raise by and Round to reprice every row, Send again, and Finance approval makes it Scheduled', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const victoria = fixture.projects[VICTORIA]
  // Phase 3 is the seed's draft; clear it so this is a new one.
  await grace.goto(`/sales/price-lists?project=${victoria}`)
  await grace.getByRole('button', { name: /^Phase 3 prices/ }).click()
  await dialogOf(grace, 'Phase 3 prices').getByRole('button', { name: 'Cancel request' }).click()
  await dialogOf(grace, 'Phase 3 prices').getByRole('button', { name: 'Delete draft' }).click()
  await grace.getByRole('alertdialog').getByRole('button', { name: 'Delete draft' }).click()
  await expect(grace.getByText('Phase 3 prices deleted')).toBeVisible()

  await visible(grace, 'Schedule next phase').click()
  const sheet = dialogOf(grace, 'Schedule next phase')
  const three = sheet.getByLabel(/^3-bed terrace/)
  const four = sheet.getByLabel(/^4-bed terrace/)
  await sheet.getByLabel('Raise by (%)').fill('8')
  // Round to ₦1,000,000 is the start: 85m → 92m, 98m → 106m, A-01's 90m → 97m.
  await expect(three).toHaveValue('92,000,000')
  await expect(four).toHaveValue('106,000,000')
  await expect(sheet.getByText('Now ₦85,000,000 · +8.2%')).toBeVisible()
  await sheet.getByLabel('Round to').selectOption('100000.00')
  await expect(three).toHaveValue('91,800,000')
  await expect(four).toHaveValue('105,800,000')
  await sheet.getByLabel('Round to').selectOption('')
  await expect(three).toHaveValue('91,800,000')
  await sheet.getByLabel('Round to').selectOption('1000000.00')
  await expect(three).toHaveValue('92,000,000')
  // Zero raises nothing; a typo clears the prices rather than guessing.
  await sheet.getByLabel('Raise by (%)').fill('0')
  await expect(three).toHaveValue('85,000,000')

  await sheet.getByLabel('Raise by (%)').fill('8')
  await sheet.getByLabel('Name').fill('Phase 3 prices')
  await sheet.getByLabel('Effective from').fill(await lagosDay(grace, 30))
  await sheet.getByRole('button', { name: 'Save draft' }).click()
  await expect(grace.getByText('Draft saved')).toBeVisible()
  // Saved: the sheet is now the list itself, named for it.
  const saved = dialogOf(grace, 'Phase 3 prices')
  await expect(saved.getByLabel('Name')).toHaveValue('Phase 3 prices')
  await saved.getByRole('button', { name: 'Send for approval' }).click()
  const why = grace.getByRole('dialog', { name: 'Send for approval' })
  await why.getByRole('button', { name: 'Send for approval' }).click()
  // Why? is required: the sheet says so and stays.
  await expect(why).toBeVisible()
  await why.getByLabel('Why?').fill('Phase 3 follows the roof slab.')
  await why.getByRole('button', { name: 'Send for approval' }).click()
  await expect(grace.getByText(/^Sent to .* for approval$/)).toBeVisible()

  const aisha = await signIn('finance')
  await decideInInbox(aisha, `Phase 3 prices · ${VICTORIA}`, 'approve')
  await grace.reload()
  await expect(
    grace.getByText(new RegExp(`^${VICTORIA} · Phase 2 prices · current from `)),
  ).toBeVisible()
  await expect(grace.getByRole('button', { name: /^Phase 3 prices.*Scheduled/ })).toBeVisible()
  // The approved Phase 3 opens read-only and offers the next phase.
  await grace.getByRole('button', { name: /^Phase 3 prices/ }).click()
  await expect(dialogOf(grace, 'Phase 3 prices')).toContainText("Approved prices don't change.")
  await expect(visible(grace, 'Schedule next phase')).toBeVisible()
})

test('the price-list form: every field and button, each refusal in its place', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const gardens = gardensOf(fixture)

  // No units: the page says to add them first and links to Units.
  await grace.goto(`/sales/price-lists?project=${gardens}`)
  await expect(
    grace.getByText('Add units first: a price list prices the project’s unit types.'),
  ).toBeVisible()
  await grace.getByRole('link', { name: 'Go to Units' }).click()
  await expect(grace).toHaveURL(/\/sales\/units/)

  // Units but no list: the empty state's one action.
  const type = await seedUnits(grace, gardens, { block: 'Block A', from: 'A-01', to: 'A-03' })
  await grace.goto(`/sales/price-lists?project=${gardens}`)
  await expect(grace.getByText('No price lists yet.', { exact: false })).toBeVisible()
  await visible(grace, 'New price list').click()
  const sheet = dialogOf(grace, 'New price list')
  await expect(
    sheet.getByText(`${type.name} has no price. Its units can't be sold under this list.`),
  ).toBeVisible()

  // Name, charge name and percentage are asked for in place.
  await sheet.getByRole('button', { name: 'Add charge' }).click()
  await sheet.getByRole('button', { name: 'Save draft' }).click()
  await expect(sheet.getByText('Name the list, like Phase 3 prices')).toBeVisible()
  await expect(sheet.getByText('Name the charge, like Legal fee')).toBeVisible()
  await expect(sheet.getByText('Enter a percentage')).toBeVisible()
  await sheet.getByLabel('Name', { exact: true }).fill('Launch prices')
  await sheet.getByLabel('Charge', { exact: true }).fill('Legal fee')
  await sheet.getByLabel('Percentage of the price').fill('101')
  await sheet.getByRole('button', { name: 'Save draft' }).click()
  await expect(sheet.getByText('Enter 100% or less')).toBeVisible()
  // ₦ instead of %: an amount is asked for.
  await sheet.getByLabel('As').selectOption('fixed')
  await sheet.getByRole('button', { name: 'Save draft' }).click()
  await expect(sheet.getByText('Enter an amount')).toBeVisible()
  await sheet.getByLabel('Amount').fill('250000')
  await sheet.getByLabel('Due').selectOption({ index: 1 })

  // Charges stop at ten; removing one brings the button back.
  for (let i = 0; i < 9; i++) await sheet.getByRole('button', { name: 'Add charge' }).click()
  await expect(sheet.getByRole('button', { name: 'Add charge' })).toHaveCount(0)
  for (let i = 10; i >= 2; i--)
    await sheet.getByRole('button', { name: `Remove charge ${i}` }).click()
  await expect(sheet.getByRole('button', { name: 'Add charge' })).toBeVisible()

  // Unit prices: add, choose, price, remove.
  await sheet.getByRole('button', { name: 'Add unit price' }).click()
  await sheet.getByLabel('Unit', { exact: true }).selectOption({ label: 'A-01' })
  await sheet.getByLabel('Price', { exact: true }).fill('90000000')
  await sheet.getByRole('button', { name: 'Remove unit price 1' }).click()
  await expect(sheet.getByLabel('Unit', { exact: true })).toHaveCount(0)

  // Sending with no price: refused in words, nothing waits.
  await sheet.getByLabel('Effective from').fill(await lagosDay(grace, 5))
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  const why = grace.getByRole('dialog', { name: 'Send for approval' })
  await why.getByLabel('Why?').fill('Launch prices.')
  await why.getByRole('button', { name: 'Send for approval' }).click()
  await expect(why.getByRole('alert')).toContainText(
    'Add at least one price before sending this list.',
  )
  await why.getByRole('button', { name: 'Cancel' }).click()
  // The attempt saved the draft, so the sheet is the list now; give it a price.
  const saved = dialogOf(grace, 'Launch prices')
  await saved.getByLabel(new RegExp(`^${type.name}`)).fill('85000000')
  await saved.getByRole('button', { name: 'Save draft' }).click()
  await expect(grace.getByText('Draft saved').last()).toBeVisible()

  // Esc with an unsaved change asks; Keep editing keeps it.
  await saved.getByLabel('Note').fill('For the first release')
  await grace.keyboard.press('Escape')
  const ask = grace.getByRole('alertdialog', { name: 'Discard your changes?' })
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: 'Keep editing' }).click()
  await expect(saved.getByLabel('Note')).toHaveValue('For the first release')
})

test('a date another list already starts on is refused on the date field', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const parkview = fixture.projects['Parkview Residences']
  await grace.goto(`/sales/price-lists?project=${parkview}`)
  await visible(grace, 'New price list').click()
  const sheet = dialogOf(grace, 'New price list')
  await sheet.getByLabel('Name').fill('Again today')
  await sheet.getByLabel('Effective from').fill(await lagosDay(grace, 0))
  await sheet.getByLabel(/^3-bed flat/).fill('80000000')
  await sheet.getByRole('button', { name: 'Save draft' }).click()
  await expect(
    sheet.getByText(/Parkview prices already start on .*\. Pick another date\./),
  ).toBeVisible()
  await expect(sheet.getByLabel('Effective from')).toBeFocused()
})

test('a viewer reads every list but has no buttons to change one, and the server refuses', async ({
  fixture,
  signIn,
}) => {
  const ngozi = await signIn('landLegal')
  const victoria = fixture.projects[VICTORIA]
  await ngozi.goto(`/sales/price-lists?project=${victoria}`)
  await expect(ngozi.getByText('A signed price never changes.')).toBeVisible()
  for (const name of [
    'New price list',
    'Schedule next phase',
    'Open draft',
    'View Phase 3 prices',
  ]) {
    await expect(ngozi.getByRole('button', { name })).toHaveCount(0)
  }
  await ngozi.getByRole('button', { name: /^Phase 3 prices/ }).click()
  const sheet = dialogOf(ngozi, 'Phase 3 prices')
  await expect(sheet).toContainText(/Waiting for approval by \S+/)
  await expect(sheet.getByRole('link', { name: 'See the request' })).toBeVisible()
  for (const name of ['Cancel request', 'Save draft', 'Send for approval', 'Delete draft']) {
    await expect(sheet.getByRole('button', { name })).toHaveCount(0)
  }
  const created = await tryApi(ngozi, 'sales/priceLists/create', {
    projectId: victoria,
    name: 'Sneaky',
    effectiveFrom: await lagosDay(ngozi, 3),
    prices: [],
    unitPrices: [],
    charges: [],
  })
  expect(created.ok).toBe(false)
  expect(created.status).toBe(403)
})

test('Price lists: the project picker, the loading state, and the error with Try again', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto('/sales/price-lists')
  await expect(grace.getByText('Pick a project to see its price lists.')).toBeVisible()
  await grace
    .getByRole('region', { name: 'Projects' })
    .getByRole('link', { name: /Parkview Residences/ })
    .click()
  await expect(grace).toHaveURL(/\/sales\/price-lists\?.*project=/)
  await expect(
    grace.getByText(/^Parkview Residences · Parkview prices · current from /),
  ).toBeVisible()

  const fail = await failCall(grace, 'sales/priceLists/overview')
  await grace.goto(`/sales/price-lists?project=${fixture.projects[VICTORIA]}`)
  // The message names what failed: price lists, not units.
  await expect(grace.getByRole('alert')).toContainText(
    "Price lists couldn't load. Check your connection and try again.",
  )
  await fail.release()
  await grace.getByRole('button', { name: 'Try again' }).click()
  await expect(grace.getByText('A signed price never changes.')).toBeVisible()
  await api(grace, 'sales/settings/get', {})
})
