import {
  api,
  decideInInbox,
  expect,
  GARDENS,
  gardensOf,
  lagosDay,
  seedDraft,
  seedUnits,
  sendList,
  test,
  visible,
} from '../support/sales-click'

// Price lists after a decision (Sales plan §11, price-approval): a rejected list goes back to an
// editable draft with the approver's comment, and a past date is refused. Desktop and phone.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test('a rejected price list is an editable draft with the comment, and can be sent again', async ({
  fixture,
  signIn,
}) => {
  const projectId = gardensOf(fixture)
  const grace = await signIn('sales')
  const type = await seedUnits(grace, projectId, { block: 'Block A', from: 'A-01', to: 'A-04' })
  const list = await seedDraft(grace, projectId, {
    name: 'Launch prices',
    effectiveFrom: await lagosDay(grace, 1),
    prices: [{ typeId: type.id, price: '85000000' }],
  })
  await sendList(grace, list)
  const aisha = await signIn('finance')
  await decideInInbox(
    aisha,
    `Launch prices · ${GARDENS}`,
    'reject',
    'Hold until the roof slab is done.',
  )

  // Back as Grace: the column reads Rejected, and the one action is Open draft.
  await grace.goto(`/sales/price-lists?project=${projectId}`)
  await expect(grace.getByText('Rejected', { exact: true }).first()).toBeVisible()
  await expect(grace.getByRole('button', { name: 'New price list' })).toHaveCount(0)
  await visible(grace, 'Open draft').click()
  const sheet = grace.getByRole('dialog', { name: 'Launch prices' })
  await expect(
    sheet.getByText('Rejected by Aisha Bello: Hold until the roof slab is done.'),
  ).toBeVisible()
  // Editable: fields, Save draft, Send for approval and Delete draft are there.
  await expect(sheet.getByLabel('Name')).toHaveValue('Launch prices')
  await sheet.getByLabel('Name').fill('Launch prices v2')
  await sheet.getByRole('button', { name: 'Save draft' }).click()
  await expect(grace.getByText('Draft saved')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Delete draft' })).toBeVisible()

  // Send again: the list waits once more, and the old rejection no longer shows.
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  const send = grace.getByRole('dialog', { name: 'Send for approval' })
  await send.getByLabel('Why?').fill('Roof slab is done.')
  await send.getByRole('button', { name: 'Send for approval' }).click()
  await expect(grace.getByText(/^Sent to .* for approval$/)).toBeVisible()
  await expect(grace.getByText('Waiting for approval').first()).toBeVisible()
  await expect(grace.getByText('Rejected by Aisha Bello')).toHaveCount(0)
})

test('a past effective date is refused with "Pick today or a later date." and nothing is saved', async ({
  fixture,
  signIn,
}) => {
  const projectId = gardensOf(fixture)
  const grace = await signIn('sales')
  const type = await seedUnits(grace, projectId, { block: 'Block A', from: 'A-01', to: 'A-04' })
  await grace.goto(`/sales/price-lists?project=${projectId}`)
  await visible(grace, 'New price list').click()
  const sheet = grace.getByRole('dialog', { name: 'New price list' })
  await sheet.getByLabel('Name').fill('Backdated prices')
  await sheet.getByLabel('Effective from').fill(await lagosDay(grace, -1))
  await sheet.getByLabel(new RegExp(`^${type.name}`)).fill('85000000')

  // Send for approval and Save draft both stop at the date, in place.
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(sheet.getByText('Pick today or a later date.')).toBeVisible()
  await expect(sheet.getByLabel('Effective from')).toBeFocused()
  await sheet.getByRole('button', { name: 'Save draft' }).click()
  await expect(sheet.getByText('Pick today or a later date.')).toBeVisible()
  await expect(grace.getByText('Draft saved')).toHaveCount(0)

  // Today is accepted; the server holds no list from the refused tries.
  const lists = await api<{ items: unknown[]; total: number }>(grace, 'sales/priceLists/list', {
    projectId,
    page: 1,
    pageSize: 10,
  })
  expect(lists.total).toBe(0)
  await sheet.getByLabel('Effective from').fill(await lagosDay(grace, 0))
  await sheet.getByRole('button', { name: 'Save draft' }).click()
  await expect(grace.getByText('Draft saved')).toBeVisible()
})
