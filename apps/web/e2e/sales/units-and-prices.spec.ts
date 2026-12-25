import { createMemberFixture } from '../support/fixtures'
import { notAskRow } from '../support/not-ask-row'
import { api, expect, fillRun, GARDENS, gardensOf, test, visible } from '../support/sales'
import { HOME_GREETING, signInWithTotp } from '../support/sign-in'
import { chooseRole, pasteEmails, uniqueAddress } from '../support/team'

// J-SAL-01 (Sales slice 1): Grace adds a project's units in three clicks, prices them with a
// list Finance approves, then schedules the next phase. Desktop and phone.

test.setTimeout(240_000)

test('Grace adds units, prices them, Aisha approves, and the next phase is raised by 8%', async ({
  fixture,
  signIn,
}) => {
  const projectId = gardensOf(fixture)
  const grace = await signIn('sales')

  // A unit someone already added: the preview skips it, never changes it.
  const type = await api<{ id: string }>(grace, 'sales/unitTypes/create', {
    projectId,
    name: '3-bed terrace',
    kind: 'house',
    bedrooms: 3,
    sizeSqm: '180',
  })
  await api(grace, 'sales/units/bulkCreate', {
    projectId,
    rows: [{ blockName: 'Block A', from: 'A-07', typeId: type.id }],
  })

  // Project → Units tab → Add units (1).
  await grace.goto(`/projects/${projectId}?tab=units`)
  await expect(grace.getByRole('heading', { name: GARDENS, level: 1 })).toBeVisible()
  await visible(grace, 'Add units').click()
  const sheet = grace.getByRole('dialog', { name: 'Add units' })
  await expect(sheet.getByText('Nothing is created until you confirm.')).toBeVisible()
  await fillRun(sheet, 0, { block: 'Block A', from: 'A-01', to: 'A-20', type: '3-bed terrace' })
  await sheet.getByRole('button', { name: 'Add row' }).click()
  await fillRun(sheet, 1, { block: 'Block B', from: 'B-01', to: 'B-20', type: '3-bed terrace' })
  await sheet.getByRole('button', { name: 'Add row' }).click()
  await fillRun(sheet, 2, {
    block: 'Block C',
    from: 'C-01',
    to: 'C-20',
    type: '4-bed terrace',
    newType: { bedrooms: '4', size: '220' },
  })

  // Preview (2): 59 new and the planted A-07 "Exists · skipped".
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(sheet.getByText('59 units will be created')).toBeVisible()
  await expect(sheet.getByRole('row', { name: /A-07/ })).toContainText('Exists · skipped')

  // Create (3).
  await sheet.getByRole('button', { name: 'Create 59 units' }).click()
  await expect(grace.getByText(`59 units added to ${GARDENS} · 1 skipped`)).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(
    grace.getByRole('button', { name: 'A-02, No price, Available, 3-bed terrace' }),
  ).toBeVisible()
  await expect(grace.getByText('Units', { exact: true }).first()).toBeVisible()

  // New price list → prices, a corner premium and a charge → Send for approval → Why?
  await grace.goto(`/sales/price-lists?project=${projectId}`)
  await visible(grace, 'New price list').click()
  const list = grace.getByRole('dialog', { name: 'New price list' })
  await list.getByLabel('Name').fill('Launch prices')
  const today = await grace.evaluate(() =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date()),
  )
  await list.getByLabel('Effective from').fill(today)
  await list.getByLabel(/^3-bed terrace/).fill('85000000')
  await list.getByLabel(/^4-bed terrace/).fill('98000000')
  await list.getByRole('button', { name: 'Add unit price' }).click()
  await list.getByLabel('Unit', { exact: true }).selectOption({ label: 'A-01' })
  await list.getByLabel('Price', { exact: true }).fill('90000000')
  await list.getByRole('button', { name: 'Add charge' }).click()
  await list.getByLabel('Charge', { exact: true }).fill('Legal fee')
  await list.getByLabel('Percentage of the price').fill('5')
  await list.getByRole('button', { name: 'Send for approval' }).click()
  const send = grace.getByRole('dialog', { name: 'Send for approval' })
  await send.getByLabel('Why?').fill('Launch prices for the first release of E2E Gardens.')
  await send.getByRole('button', { name: 'Send for approval' }).click()
  await expect(grace.getByText(/^Sent to .* for approval$/)).toBeVisible()
  await expect(grace.getByText('Waiting for approval').first()).toBeVisible()

  // Aisha (Finance) approves from Approvals in two clicks.
  const aisha = await signIn('finance')
  await aisha.goto('/approvals')
  await aisha.getByText(`Launch prices · ${GARDENS}`).first().click()
  await visible(aisha, 'Approve Launch prices').click()
  await expect(aisha.getByText('Approved', { exact: true })).toBeVisible()

  // Back as Grace: the list is current and the tiles show prices.
  await grace.goto(`/sales/price-lists?project=${projectId}`)
  await expect(grace.getByText(`${GARDENS} · Launch prices · current from`)).toBeVisible()
  await grace.goto(`/sales/units?project=${projectId}`)
  await expect(
    grace.getByRole('button', { name: 'A-02, ₦85m, Available, 3-bed terrace' }),
  ).toBeVisible()
  await expect(
    grace.getByRole('button', { name: 'A-01, ₦90m, Available, 3-bed terrace' }),
  ).toBeVisible()

  // Schedule next phase: +8%, rounded to ₦1,000,000 → ₦92,000,000.
  await grace.goto(`/sales/price-lists?project=${projectId}`)
  await visible(grace, 'Schedule next phase').click()
  const next = grace.getByRole('dialog', { name: 'Schedule next phase' })
  await next.getByLabel('Raise by (%)').fill('8')
  await expect(next.getByLabel(/^3-bed terrace/)).toHaveValue('92,000,000')
  await expect(next.getByText('Now ₦85,000,000 · +8.2%')).toBeVisible()
})

test('a unit is held back with Undo, and the owner archives one', async ({ fixture, signIn }) => {
  const projectId = gardensOf(fixture)
  const grace = await signIn('sales')
  const type = await api<{ id: string }>(grace, 'sales/unitTypes/create', {
    projectId,
    name: 'Plot',
    kind: 'plot',
    sizeSqm: '600',
  })
  await api(grace, 'sales/units/bulkCreate', {
    projectId,
    rows: [{ blockName: 'Block A', from: 'A-01', to: 'A-03', typeId: type.id }],
  })
  await grace.goto(`/sales/units?project=${projectId}`)
  await grace.getByRole('button', { name: /^A-02, .*, Plot$/ }).click()
  const unit = grace.getByRole('dialog', { name: 'Unit A-02' })
  await unit.getByRole('button', { name: 'Hold back' }).click()
  await expect(grace.getByText('A-02 held back')).toBeVisible()
  await expect(unit.getByRole('button', { name: 'Release for sale' })).toBeVisible()
  await grace.getByRole('button', { name: 'Undo' }).click()
  await expect(grace.getByText('A-02 released for sale')).toBeVisible()
  await expect(unit.getByRole('button', { name: 'Hold back' })).toBeVisible()

  const owner = await signIn('owner')
  await owner.goto(`/sales/units?project=${projectId}`)
  await owner.getByRole('button', { name: /^A-03, .*, Plot$/ }).click()
  const sheet = owner.getByRole('dialog', { name: 'Unit A-03' })
  await sheet.getByRole('button', { name: 'More actions' }).click()
  await owner.getByRole('menuitem', { name: 'Archive unit' }).click()
  await expect(owner.getByText('A-03 archived')).toBeVisible()
})

test('Settings → Sales saves the discount limit, 5 → 7', async ({ signIn }) => {
  const owner = await signIn('owner')
  await owner.goto('/settings/sales')
  const limit = owner.getByLabel('Discount limit')
  await expect(limit).toHaveValue('5')
  await limit.fill('7')
  await owner.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(owner.getByText('Discount limit set to 7%')).toBeVisible()
  await owner.reload()
  await expect(owner.getByLabel('Discount limit')).toHaveValue('7')
})

test('Grace sees Units available and Availability on Home, and ⌘K offers Add units', async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  await expect(grace.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
  await expect(grace.getByRole('region', { name: 'Availability' })).toContainText(
    'Victoria Gardens Phase 2',
  )
  await expect(grace.getByRole('link', { name: /Units available/ })).toBeVisible()
  test.skip(testInfo.project.name === 'mobile', 'the palette opens from the search icon on phones')
  await grace.getByRole('button', { name: /Search or run a command/ }).click()
  await grace.getByRole('option', { name: 'Add units', exact: true }).filter(notAskRow).click()
  await expect(grace.getByRole('dialog', { name: 'Add units' })).toBeVisible()
})

test("a new owner's last setup step is Add units, and adding them finishes the checklist", async ({
  page,
}) => {
  const owner = createMemberFixture()
  await signInWithTotp(page, owner)
  const card = page.getByRole('region', { name: 'Finish setting up' })
  await card.getByRole('button', { name: 'Invite people' }).click()
  const invite = page.getByRole('dialog', { name: 'Invite people' })
  await pasteEmails(invite, uniqueAddress('sales'))
  await chooseRole(invite, 'Sales')
  await invite.getByRole('button', { name: 'Send invitation', exact: true }).click()
  await expect(page.getByText(/^Invitation sent to /)).toBeVisible()
  await card.getByRole('button', { name: 'We only have one company' }).click()
  await page.goto('/projects?sheet=new')
  const project = page.getByRole('dialog', { name: 'New project' })
  await project.getByLabel('Project name').fill('Victoria Gardens Phase 2')
  await project.getByLabel('State').selectOption({ label: 'Lagos' })
  await project.getByLabel('LGA').selectOption({ index: 1 })
  await project.getByRole('button', { name: 'Next' }).click()
  await project.getByRole('button', { name: 'Create project' }).click()
  await expect(
    page.getByRole('heading', { name: 'Victoria Gardens Phase 2', level: 1 }),
  ).toBeVisible()

  await page.goto('/')
  await expect(card).toContainText('6 of 8 done')
  await expect(card.getByText('Add units to Victoria Gardens Phase 2, to do')).toBeVisible()
  await card.getByRole('link', { name: 'Add units' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add units' })
  await fillRun(sheet, 0, {
    block: 'Block A',
    from: 'A-01',
    to: 'A-04',
    type: '3-bed terrace',
    newType: { bedrooms: '3', size: '180' },
  })
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await sheet.getByRole('button', { name: 'Create 4 units' }).click()
  await expect(page.getByText('4 units added to Victoria Gardens Phase 2')).toBeVisible()

  await page.goto('/')
  // Only the books are left (Finance slice 3: Accounting is on for internal organizations).
  await expect(card).toContainText('7 of 8 done')
  await expect(card.getByText(/^Start your books for .+, to do$/)).toBeVisible()
})
