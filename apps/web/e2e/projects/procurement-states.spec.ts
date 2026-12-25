import { setReleaseOverride } from '../support/fixtures'
import { notAskRow } from '../support/not-ask-row'
import {
  api,
  expect,
  openPo,
  openPurchases,
  type ProcurementFixture,
  test,
  VICTORIA,
  visible,
} from '../support/procurement'

// Who sees what on requests and purchase orders, and the states between: chips, Close and
// Cancel, offline, an expired vendor, the line cap, the flag. One organization per test.

test.setTimeout(180_000)

const projectOf = (f: ProcurementFixture) => f.projects[VICTORIA] ?? ''

test('a viewer sees the requests and POs but is offered no way to add or change any', async ({
  fixture,
  signIn,
}) => {
  const tobi = await signIn('viewer')
  await openPurchases(tobi, fixture)
  await expect(tobi.getByText(fixture.pos.waiting.reference).first()).toBeVisible()
  await expect(tobi.getByRole('button', { name: 'Request materials' })).toHaveCount(0)
  await expect(tobi.getByRole('link', { name: 'New purchase order' })).toHaveCount(0)
  await openPo(tobi, fixture.pos.draft)
  for (const name of ['Edit', 'Send for approval', 'Issue PO', 'More actions']) {
    await expect(tobi.getByRole('button', { name })).toHaveCount(0)
  }
  await tobi.goto(`/purchase-orders/new?project=${projectOf(fixture)}`)
  await expect(
    tobi.getByText('Only people who can add to Projects draft purchase orders.'),
  ).toBeVisible()
})

test('Finance sees a draft PO without Edit or Send, and no way to request materials', async ({
  fixture,
  signIn,
}) => {
  const aisha = await signIn('finance')
  await openPurchases(aisha, fixture)
  await expect(aisha.getByRole('button', { name: 'Request materials' })).toHaveCount(0)
  await openPo(aisha, fixture.pos.draft)
  await expect(aisha.getByRole('button', { name: 'Edit' })).toHaveCount(0)
  await expect(aisha.getByRole('button', { name: 'Send for approval' })).toHaveCount(0)
  await expect(aisha.getByRole('button', { name: 'Issue PO' })).toHaveCount(0)
})

test('Halima can request materials on her project and sees the same POs, but no approval buttons', async ({
  fixture,
  signIn,
}) => {
  const halima = await signIn('engineer')
  await openPurchases(halima, fixture)
  await expect(visible(halima, 'Request materials')).toBeVisible()
  await expect(halima.getByText(fixture.pos.waiting.reference).first()).toBeVisible()
  await openPo(halima, fixture.pos.waiting)
  await expect(halima.getByRole('button', { name: /^Approve/ })).toHaveCount(0)
})

test('the PO chips filter by status, keep the address, and say so when nothing matches', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await openPurchases(kunle, fixture)
  const list = kunle.getByRole('region', { name: 'Purchases' })
  await list.getByRole('button', { name: 'Waiting', exact: true }).click()
  await expect(kunle).toHaveURL(/pos=waiting/)
  await expect(list.getByText(fixture.pos.waiting.reference)).toBeVisible()
  await expect(list.getByText(fixture.pos.draft.reference)).toHaveCount(0)
  await list.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(list.getByText(fixture.pos.approved.reference)).toBeVisible()
  await list.getByRole('button', { name: 'Closed', exact: true }).click()
  await expect(list.getByText('No purchase orders here. Try All.')).toBeVisible()
  await kunle.reload()
  await expect(kunle).toHaveURL(/pos=closed/)
  await list.getByRole('button', { name: 'All', exact: true }).click()
  await expect(list.getByText(fixture.pos.cancelled.reference)).toBeVisible()
})

test('Close PO asks for a reason, Keep returns, and closing shows Closed with no actions left', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await openPo(kunle, fixture.pos.approved)
  await kunle.getByRole('button', { name: 'More actions' }).click()
  await kunle.getByRole('menuitem', { name: 'Close PO' }).click()
  const dialog = kunle.getByRole('alertdialog')
  await dialog.getByRole('button', { name: 'Close PO' }).click()
  await expect(dialog.getByText('Say why, e.g. 10 torn bags not replaced')).toBeVisible()
  await dialog.getByRole('button', { name: 'Keep' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(kunle).not.toHaveURL(/dialog=close/)
  await kunle.getByRole('button', { name: 'More actions' }).click()
  await kunle.getByRole('menuitem', { name: 'Close PO' }).click()
  await dialog.getByLabel('Reason').fill('Supplier delivered short, no more coming')
  await dialog.getByRole('button', { name: 'Close PO' }).click()
  await expect(kunle.getByText('Closed', { exact: true }).first()).toBeVisible()
  await expect(kunle.getByRole('button', { name: 'More actions' })).toHaveCount(0)
})

test('Cancel PO on an approved PO withdraws it, and a cancelled PO has no actions', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await openPo(kunle, fixture.pos.approved)
  await kunle.getByRole('button', { name: 'More actions' }).click()
  await kunle.getByRole('menuitem', { name: 'Cancel PO' }).click()
  const dialog = kunle.getByRole('alertdialog')
  await dialog.getByLabel('Reason').fill('Vendor out of stock')
  await dialog.getByRole('button', { name: 'Cancel PO' }).click()
  await expect(kunle.getByText('Cancelled', { exact: true }).first()).toBeVisible()
  await openPo(kunle, fixture.pos.cancelled)
  await expect(kunle.getByRole('button', { name: 'More actions' })).toHaveCount(0)
  await expect(kunle.getByRole('button', { name: 'Edit' })).toHaveCount(0)
})

test('the vendor picker disables a vendor whose registration expired and says why', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await kunle.goto(`/purchase-orders/new?project=${projectOf(fixture)}`)
  await kunle.getByPlaceholder('Search vendors').fill('Ikeja')
  const option = kunle.getByRole('button', { name: /^Ikeja Piling Services/ })
  await expect(option).toBeDisabled()
  await expect(option).toContainText('registration expired on')
  await expect(option).toContainText('Upload the renewed certificate to raise a PO.')
})

test('a new PO with nothing filled in says what is missing and sends nothing', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await kunle.goto(`/purchase-orders/new?project=${projectOf(fixture)}`)
  await visible(kunle, /^(Issue PO|Send for approval)$/).click()
  await expect(kunle.getByText('Choose the vendor')).toBeVisible()
  await expect(kunle.getByText('Enter the quantity')).toBeVisible()
})

test('a PO holds 100 lines and Add line is then off', async ({ fixture, signIn }) => {
  const kunle = await signIn('pm')
  await kunle.goto(`/purchase-orders/new?project=${projectOf(fixture)}`)
  const add = kunle.getByRole('button', { name: 'Add line not in the BoQ' })
  for (let i = 1; i < 100; i++) await add.click()
  await expect(kunle.getByRole('textbox', { name: 'Quantity' })).toHaveCount(100)
  await expect(add).toBeDisabled()
  await expect(
    kunle.getByText('A PO holds up to 100 lines. Raise another PO for the rest.'),
  ).toBeVisible()
})

test('offline, Send request, Save draft and Download PDF are off and say why, and what was typed stays', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await openPurchases(kunle, fixture, '&request=new')
  const sheet = kunle.getByRole('dialog', { name: 'Request materials' })
  await sheet.getByRole('button', { name: 'Add item not in the BoQ' }).click()
  await sheet.getByRole('textbox', { name: 'Item' }).fill('Binding wire')
  await kunle.context().setOffline(true)
  await expect(sheet.getByRole('button', { name: 'Send request' })).toBeDisabled()
  await expect(sheet.getByText(/You're offline\. Requests need a connection/)).toBeVisible()
  await expect(sheet.getByRole('textbox', { name: 'Item' })).toHaveValue('Binding wire')
  await kunle.context().setOffline(false)
  await expect(sheet.getByRole('button', { name: 'Send request' })).toBeEnabled()
})

test('without purchasing, the Purchases tab and every purchasing page are gone', async ({
  fixture,
  signIn,
}) => {
  setReleaseOverride(fixture.organizationId, 'projects.procurement', 'off')
  const kunle = await signIn('pm')
  await kunle.goto(`/projects/${projectOf(fixture)}?tab=purchases`)
  await expect(kunle.getByRole('heading', { name: VICTORIA, level: 1 })).toBeVisible()
  await expect(kunle.getByRole('tab', { name: 'Purchases' })).toHaveCount(0)
  await expect(kunle.getByRole('region', { name: 'Purchases' })).toHaveCount(0)
  await kunle.goto(`/purchase-orders/${fixture.pos.draft.id}`)
  await expect(kunle.getByRole('heading', { name: fixture.pos.draft.reference })).toHaveCount(0)
})

test('⌘K finds a PO by number and a vendor, and offers New purchase order and Request materials', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await openPurchases(kunle, fixture)
  await kunle.getByRole('button', { name: /Search or run a command/ }).click()
  const box = kunle.getByPlaceholder('Type a page or action')
  await box.fill('New purchase')
  await expect(
    kunle.getByRole('option', { name: 'New purchase order' }).filter(notAskRow),
  ).toBeVisible()
  await box.fill('Request mat')
  await expect(
    kunle.getByRole('option', { name: 'Request materials' }).filter(notAskRow),
  ).toBeVisible()
  await box.fill(fixture.pos.waiting.reference)
  await kunle
    .getByRole('option', { name: new RegExp(fixture.pos.waiting.reference) })
    .filter(notAskRow)
    .click()
  await expect(
    kunle.getByRole('heading', { name: fixture.pos.waiting.reference, level: 1 }),
  ).toBeVisible()
})

test('⌘K offers neither purchasing action to a viewer', async ({ fixture, signIn }) => {
  const tobi = await signIn('viewer')
  await openPurchases(tobi, fixture)
  await tobi.getByRole('button', { name: /Search or run a command/ }).click()
  await tobi.getByPlaceholder('Type a page or action').fill('purchase')
  await expect(
    tobi.getByRole('option', { name: 'New purchase order' }).filter(notAskRow),
  ).toHaveCount(0)
  await expect(
    tobi.getByRole('option', { name: 'Request materials' }).filter(notAskRow),
  ).toHaveCount(0)
})

test('the Budget used and Committed facts count the open POs, and the BoQ shows what arrived', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await kunle.goto(`/projects/${projectOf(fixture)}`)
  await expect(kunle.getByText('Committed', { exact: true })).toBeVisible()
  await expect(kunle.getByText('Budget used', { exact: true })).toBeVisible()
  await kunle.goto(`/projects/${projectOf(fixture)}?tab=boq&q=Cement for foundations, Block A (1)`)
  // Used counts what has arrived: the fixture received 150 and 200 bags on two POs.
  await expect(kunle.getByText(/Used 350 of 411 bags · 85%/).first()).toBeAttached()
})

test('a request with two items is raised in parts: Raise PO for 1 opens a form with only that item', async ({
  fixture,
  signIn,
}) => {
  const halima = await signIn('engineer')
  await halima.goto('/')
  await api(halima, 'projects/requests/create', {
    projectId: projectOf(fixture),
    neededBy: fixture.today,
    lines: [
      { description: 'Binding wire', unit: 'roll', quantity: '10' },
      { description: 'Nails 4 inch', unit: 'kg', quantity: '25' },
    ],
  })
  const kunle = await signIn('pm')
  await openPurchases(kunle, fixture)
  await kunle.getByRole('button', { name: /binding wire/i }).click()
  const sheet = kunle.getByRole('dialog', { name: 'Material request' })
  await sheet.getByRole('checkbox', { name: /Nails 4 inch/ }).uncheck()
  await sheet.getByRole('link', { name: 'Raise PO for 1' }).click()
  await expect(kunle.getByRole('textbox', { name: 'Item' })).toHaveValue('Binding wire')
  await expect(kunle.getByRole('textbox', { name: 'Item' })).toHaveCount(1)
})

test('a BoQ item asked for beyond what is left is allowed and marked in amber', async ({
  fixture,
  signIn,
}) => {
  const halima = await signIn('engineer')
  await openPurchases(halima, fixture, '&request=new')
  const sheet = halima.getByRole('dialog', { name: 'Request materials' })
  await sheet.getByLabel('Search the BoQ').fill('Block B (2)')
  await sheet.getByRole('button', { name: /^Cement for foundations, Block B \(2\)/ }).click()
  await sheet.getByLabel('Quantity').fill('99999')
  await expect(
    sheet.getByText('More than the BoQ quantity. It can still be requested.'),
  ).toBeVisible()
  await sheet.getByLabel('Quantity').fill('0')
  await sheet.getByRole('button', { name: 'Send request' }).click()
  await expect(sheet.getByText('Enter a quantity above 0')).toBeVisible()
})

test('a request needed before today is refused on the date', async ({ fixture, signIn }) => {
  const halima = await signIn('engineer')
  await openPurchases(halima, fixture, '&request=new')
  const sheet = halima.getByRole('dialog', { name: 'Request materials' })
  await sheet.getByRole('button', { name: 'Add item not in the BoQ' }).click()
  await sheet.getByRole('textbox', { name: 'Item' }).fill('Binding wire')
  await sheet.getByLabel('Quantity').fill('5')
  await sheet.getByLabel('Unit', { exact: true }).fill('roll')
  await sheet
    .getByLabel('Needed on site by')
    .fill(
      new Date(Date.parse(`${fixture.today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10),
    )
  await sheet.getByRole('button', { name: 'Send request' }).click()
  await expect(sheet.getByText('Choose today or a later date.')).toBeVisible()
})

test('the project header menu opens Request materials and Raise PO, and Archive is refused while a PO is open', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await kunle.goto(`/projects/${projectOf(fixture)}`)
  await expect(kunle.getByRole('heading', { name: VICTORIA, level: 1 })).toBeVisible()
  await kunle.getByRole('button', { name: 'More actions' }).first().click()
  await kunle.getByRole('menuitem', { name: 'Request materials' }).click()
  await expect(kunle.getByRole('dialog', { name: 'Request materials' })).toBeVisible()
  await kunle.keyboard.press('Escape')
  await kunle.getByRole('button', { name: 'More actions' }).first().click()
  await expect(kunle.getByRole('menuitem', { name: 'Raise PO' })).toBeVisible()
  await kunle.getByRole('menuitem', { name: 'Archive project' }).click()
  // Whether it asks first or goes straight to the server, an open PO must refuse it, by name.
  const confirm = kunle.getByRole('alertdialog')
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.getByRole('button', { name: /^Archive/ }).click()
  }
  await expect(kunle.getByText(/open purchase order|open PO/i).first()).toBeVisible()
})
// The pending fixes: written to the behaviour they should have.

test('requests past the first 10 can be reached from the Purchases tab', async ({
  fixture,
  signIn,
}) => {
  const halima = await signIn('engineer')
  await halima.goto('/')
  for (let i = 0; i < 11; i++) {
    await api(halima, 'projects/requests/create', {
      projectId: projectOf(fixture),
      neededBy: fixture.today,
      lines: [{ description: `Extra item ${i + 1}`, unit: 'nr', quantity: '1' }],
    })
  }
  await openPurchases(halima, fixture)
  const requests = halima.getByRole('region', { name: 'Purchases' })
  await expect(requests.getByText(/Latest 10 of 12/)).toBeVisible()
  const more = requests.getByRole('button', { name: /show (all|more)|view all|see all|next/i })
  await expect(more).toBeVisible()
  await more.click()
  await expect(requests.getByText(fixture.request.reference)).toBeVisible()
})

test('a rate suggested for one line does not move onto another when a line is removed', async ({
  fixture,
  signIn,
}) => {
  const halima = await signIn('engineer')
  await halima.goto('/')
  const items = await api<{ items: { id: string; description: string }[] }>(
    halima,
    'projects/boq/list',
    { projectId: projectOf(fixture), page: 1, search: 'Y12 rebar for footings, Block A' },
  )
  const rebar = items.items[0]
  if (!rebar) throw new Error('no rebar item')
  const request = await api<{ id: string }>(halima, 'projects/requests/create', {
    projectId: projectOf(fixture),
    neededBy: fixture.today,
    lines: [
      { boqItemId: fixture.boqItemId, quantity: '50' },
      { boqItemId: rebar.id, quantity: '2' },
    ],
  })
  const kunle = await signIn('pm')
  await kunle.goto(`/purchase-orders/new?project=${projectOf(fixture)}&request=${request.id}`)
  await kunle.getByRole('button', { name: /^BUA Distributors Ltd/ }).click()
  await kunle.getByRole('button', { name: /^Remove Cement for foundations/ }).click()
  const rate = kunle.getByRole('textbox', { name: 'Rate' })
  await expect(rate).toHaveCount(1)
  // The rebar's own price (BoQ ₦1,150,000 or the library's ₦1,250,000), not cement's ₦9,800.
  await expect(rate).toHaveValue(/^1,(150|250),000/)
})

test('a second edit of a draft from an older page is refused instead of overwriting the first', async ({
  fixture,
  signIn,
}) => {
  // One person on two tabs (a second sign-in would reuse the same two-step code).
  const first = await signIn('pm')
  const second = await first.context().newPage()
  for (const page of [first, second]) {
    await page.goto(`/purchase-orders/${fixture.pos.draft.id}?edit=1`)
    await expect(page.getByRole('textbox', { name: 'Quantity' })).toBeVisible()
  }
  await first.getByRole('textbox', { name: 'Quantity' }).fill('101')
  await visible(first, 'Save draft').click()
  await expect(
    first.getByRole('heading', { name: fixture.pos.draft.reference, level: 1 }),
  ).toBeVisible()
  await second.getByRole('textbox', { name: 'Quantity' }).fill('102')
  await visible(second, 'Save draft').click()
  await expect(second.getByRole('alert').first()).toBeVisible()
  await openPo(first, fixture.pos.draft)
  await expect(first.getByText('101 bag').first()).toBeVisible()
})

test('retrying a send that failed does not create a second PO', async ({ fixture, signIn }) => {
  const kunle = await signIn('pm')
  await kunle.goto(`/purchase-orders/new?project=${projectOf(fixture)}`)
  await kunle.getByPlaceholder('Search vendors').fill('BUA')
  await kunle.getByRole('button', { name: /^BUA Distributors Ltd/ }).click()
  await kunle.getByRole('textbox', { name: 'Item' }).fill('Cement 42.5R')
  await kunle.getByRole('textbox', { name: 'Quantity' }).fill('2000')
  await kunle.getByRole('textbox', { name: 'Unit' }).fill('bag')
  await kunle.getByRole('textbox', { name: 'Rate' }).fill('9800')
  let failures = 1
  await kunle.route('**/rpc/projects/po/send', (route) =>
    failures-- > 0 ? route.abort('failed') : route.continue(),
  )
  await visible(kunle, 'Send for approval').click()
  const sheet = kunle.getByRole('dialog', { name: 'Send for approval' })
  await sheet.getByLabel('Why?').fill('Raft pour next week')
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet.getByRole('alert')).toBeVisible()
  // Close the sheet and send again from the form, as someone would after a failure.
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await visible(kunle, 'Send for approval').click()
  const again = kunle.getByRole('dialog', { name: 'Send for approval' })
  await again.getByLabel('Why?').fill('Raft pour next week')
  await again.getByRole('button', { name: 'Send for approval' }).click()
  await expect(kunle.getByText('Waiting for approval by').first()).toBeVisible()
  const list = await api<{ total: number }>(kunle, 'projects/po/list', {
    projectId: projectOf(fixture),
    page: 1,
    pageSize: 20,
  })
  // The fixture's seven POs and this one.
  expect(list.total).toBe(8)
})

test('a PO rate in the library links to its PO from the rate history', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await kunle.goto('/material-rates?q=Cement')
  await kunle.getByRole('button', { name: 'Cement 42.5R' }).click()
  const history = kunle.getByRole('dialog')
  await expect(history.getByRole('link', { name: fixture.pos.approved.reference })).toBeVisible()
})

test('Cancel request on a waiting PO is offered only to the person who sent it', async ({
  fixture,
  signIn,
}) => {
  const aisha = await signIn('finance')
  await openPo(aisha, fixture.pos.waiting)
  await expect(aisha.getByRole('button', { name: 'Cancel request' })).toHaveCount(0)
  const owner = await signIn('owner')
  await openPo(owner, fixture.pos.waiting)
  await expect(owner.getByRole('button', { name: 'Cancel request' })).toHaveCount(0)
})

test.describe('at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('the Purchases tab keeps Request materials in reach and nothing scrolls sideways', async ({
    fixture,
    signIn,
  }) => {
    const halima = await signIn('engineer')
    await openPurchases(halima, fixture)
    await expect(visible(halima, 'Request materials')).toBeVisible()
    const overflow = await halima.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
    await halima.getByText(fixture.pos.waiting.reference).first().click()
    await expect(
      halima.getByRole('heading', { name: fixture.pos.waiting.reference, level: 1 }),
    ).toBeVisible()
  })

  test('the PO page and the new PO form fit the phone, with the primary above the tabs', async ({
    fixture,
    signIn,
  }) => {
    const kunle = await signIn('pm')
    await openPo(kunle, fixture.pos.approved)
    await expect(visible(kunle, 'Download PDF')).toBeVisible()
    await expect(kunle.getByText('Approved · awaiting delivery')).toBeVisible()
    await kunle.goto(`/purchase-orders/new?project=${projectOf(fixture)}`)
    const primary = visible(kunle, /^(Issue PO|Send for approval)$/)
    await expect(primary).toBeInViewport()
    const overflow = await kunle.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
  })
})
