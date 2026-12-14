import { releaseFlags } from '../support/fixtures'
import {
  api,
  decideInInbox,
  expect,
  expectNoSidewaysScroll,
  expectTheme,
  failCall,
  GARDENS,
  gardensOf,
  holdCall,
  isPhone,
  test,
  tryApi,
  useDark,
  visible,
} from '../support/sales-click'

// Click-through of the unit sheet, Edit unit, the unit's page, Unit types, archive and restore:
// every button, the refusals in the server's words, and the keyboard alone. 1280 and 375 px.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

const VICTORIA = 'Victoria Gardens Phase 2'

test('Unit sheet: facts, Hold back and Release for sale with Undo, Open unit, keyboard only', async ({
  fixture,
  signIn,
}, testInfo) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  await grace.goto(`/sales/units?project=${fixture.projects[VICTORIA]}`)
  await grace.getByRole('button', { name: /^A-01,/ }).click()
  const sheet = grace.getByRole('dialog', { name: 'Unit A-01' })
  await expect(sheet).toContainText('Available')
  await expect(sheet).toContainText('3-bed terrace · 180 m² · Block A')
  await expect(sheet).toContainText('₦90,000,000.00')
  await expect(sheet).toContainText('Its own price on Phase 2 prices · from')
  // Grace can edit and hold back, not archive: her ⋯ only sends an application form.
  await expect(sheet.getByRole('button', { name: 'Edit' })).toBeVisible()
  await sheet.getByRole('button', { name: 'More actions' }).click()
  await expect(grace.getByRole('menuitem')).toHaveText(['Send application form'])
  await grace.keyboard.press('Escape')
  await expect(sheet.getByRole('link', { name: 'Open unit' })).toBeVisible()

  await sheet.getByRole('button', { name: 'Hold back' }).click()
  await expect(grace.getByText('A-01 held back')).toBeVisible()
  await expect(sheet).toContainText("Not released. It isn't offered for sale until it's released.")
  await sheet.getByRole('button', { name: 'Release for sale' }).click()
  await expect(grace.getByText('A-01 released for sale')).toBeVisible()
  // Undo of a release holds it back again.
  await grace
    .getByRole('listitem')
    .filter({ hasText: 'A-01 released for sale' })
    .getByRole('button', { name: 'Undo' })
    .click()
  await expect(sheet.getByRole('button', { name: 'Release for sale' })).toBeVisible()
  await sheet.getByRole('button', { name: 'Release for sale' }).click()
  await expect(sheet.getByRole('button', { name: 'Hold back' })).toBeVisible()

  // Keyboard only: Tab reaches Edit and Enter opens it, with the number field focused.
  let reached = false
  for (let i = 0; i < 12 && !reached; i++) {
    await grace.keyboard.press('Tab')
    reached = await grace.evaluate(() => document.activeElement?.textContent?.trim() === 'Edit')
  }
  expect(reached, 'Edit is reachable by Tab').toBe(true)
  await grace.keyboard.press('Enter')
  const edit = grace.getByRole('dialog', { name: 'Edit A-01' })
  await expect(edit).toBeVisible()
  // Desktop puts the cursor in the first field; phones keep the keyboard down.
  if (!isPhone(testInfo)) await expect(edit.getByLabel('Unit number')).toBeFocused()
  await grace.keyboard.press('Escape')
  // Nothing was typed, so Esc closes without asking, back on the unit.
  await expect(edit).toBeHidden()
  await expect(sheet).toBeVisible()

  await sheet.getByRole('link', { name: 'Open unit' }).click()
  await expect(grace).toHaveURL(/\/sales\/units\/[0-9a-f-]+/)
  await expect(grace.getByRole('heading', { name: 'Unit A-01', level: 1 })).toBeVisible()
})

test('Edit unit: every refusal in place, a saved change, the discard prompt and a stale save', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto(`/sales/units?project=${fixture.projects[VICTORIA]}`)
  await grace.getByRole('button', { name: /^A-05,/ }).click()
  await grace
    .getByRole('dialog', { name: 'Unit A-05' })
    .getByRole('button', { name: 'Edit' })
    .click()
  const edit = grace.getByRole('dialog', { name: 'Edit A-05' })
  await expect(edit.getByLabel('Unit number')).toHaveValue('A-05')
  await expect(edit.getByLabel('Block')).toHaveValue('Block A')
  await expect(edit.getByLabel('Size (m²)')).toHaveValue('180')

  // A number that can't be one, one that's taken, a size of zero.
  await edit.getByLabel('Unit number').fill('A 05')
  await edit.getByRole('button', { name: 'Save unit' }).click()
  await expect(edit.getByText('Use letters, digits, - or /, like A-14')).toBeVisible()
  await expect(edit.getByLabel('Unit number')).toBeFocused()
  await edit.getByLabel('Unit number').fill('A-06')
  await edit.getByRole('button', { name: 'Save unit' }).click()
  await expect(edit.getByText('A-06 is already a unit in this project.')).toBeVisible()
  await edit.getByLabel('Unit number').fill('A-05')
  await edit.getByLabel('Size (m²)').fill('0')
  await edit.getByRole('button', { name: 'Save unit' }).click()
  await expect(edit.getByText('Enter a size above 0')).toBeVisible()
  await edit.getByLabel('Size (m²)').fill('180')

  // Cancel with changes asks; Keep editing keeps what was typed.
  await edit.getByLabel('Notes').fill('Corner plot, faces the park')
  await edit.getByRole('button', { name: 'Cancel' }).click()
  const ask = grace.getByRole('alertdialog', { name: 'Discard your changes?' })
  await ask.getByRole('button', { name: 'Keep editing' }).click()
  await expect(edit.getByLabel('Notes')).toHaveValue('Corner plot, faces the park')

  // A change from someone else while this is open: stale, with Check the latest.
  const found = await api<{ items: { id: string }[] }>(grace, 'sales/units/list', {
    q: 'A-05',
    page: 1,
    pageSize: 5,
    sort: 'number',
    dir: 'asc',
  })
  const unit = await api<{ id: string; version: number }>(grace, 'sales/units/get', {
    id: found.items[0]?.id,
  })
  const owner = await signIn('owner')
  await api(owner, 'sales/units/update', {
    id: unit.id,
    expectedVersion: unit.version,
    notes: 'Changed by the owner',
  })
  await edit.getByRole('button', { name: 'Save unit' }).click()
  await expect(edit.getByRole('alert')).toContainText(
    'a moment ago. Check the latest, then save again.',
  )
  await expect(edit.getByRole('button', { name: 'Save unit' })).toBeDisabled()
  await edit.getByRole('button', { name: 'Check the latest' }).click()
  // My own notes stay on top of their change; saving now works.
  await expect(edit.getByLabel('Notes')).toHaveValue('Corner plot, faces the park')
  await edit.getByRole('button', { name: 'Save unit' }).click()
  await expect(grace.getByText('A-05 saved')).toBeVisible()
  await expect(edit).toBeHidden()
  await expect(grace.getByRole('dialog', { name: 'Unit A-05' })).toContainText(
    'Corner plot, faces the park',
  )
})

test('Edit unit: Cancel on an untouched form closes at once, and the block can move', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto(`/sales/units?project=${fixture.projects[VICTORIA]}`)
  await grace.getByRole('button', { name: /^B-05,/ }).click()
  await grace
    .getByRole('dialog', { name: 'Unit B-05' })
    .getByRole('button', { name: 'Edit' })
    .click()
  const edit = grace.getByRole('dialog', { name: 'Edit B-05' })
  await edit.getByRole('button', { name: 'Cancel' }).click()
  await expect(edit).toBeHidden()
  await grace
    .getByRole('dialog', { name: 'Unit B-05' })
    .getByRole('button', { name: 'Edit' })
    .click()
  await edit.getByLabel('Block').fill('Block C')
  await edit.getByRole('button', { name: 'Save unit' }).click()
  await expect(grace.getByText('B-05 saved')).toBeVisible()
  await expect(grace.getByRole('dialog', { name: 'Unit B-05' })).toContainText('Block C')
})

test("a unit's page: facts, price history, activity, Hold back, Edit, and a unit that isn't there", async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const victoria = fixture.projects[VICTORIA]
  await grace.goto(`/sales/units?project=${victoria}&view=list`)
  await grace.getByRole('button', { name: /^A-01\b/ }).click()
  await grace
    .getByRole('dialog', { name: 'Unit A-01' })
    .getByRole('link', { name: 'Open unit' })
    .click()
  await expect(grace.getByRole('heading', { name: 'Unit A-01', level: 1 })).toBeVisible()
  await expect(grace.getByText(`${VICTORIA} · Block A`)).toBeVisible()
  for (const fact of ['Type', 'Block', 'Current list', 'Added']) {
    await expect(grace.getByText(fact, { exact: true }).first()).toBeVisible()
  }
  await expect(grace.getByText('Phase 2 prices').first()).toBeVisible()
  const history = grace.getByRole('region', { name: 'Price history' })
  await expect(history).toContainText('Phase 2 prices')
  await expect(history).toContainText('its own price')
  await expect(history).toContainText('₦90,000,000')
  await expect(history.getByText('Current')).toBeVisible()
  await expect(grace.getByRole('region', { name: 'Activity' })).toBeVisible()

  // Aisha approves Phase 3: it joins the history as Scheduled, with A-01's own price.
  const aisha = await signIn('finance')
  await decideInInbox(aisha, `Phase 3 prices · ${VICTORIA}`, 'approve')
  await grace.reload()
  await expect(history).toContainText('Phase 3 prices')
  await expect(history).toContainText('₦97,000,000')
  await expect(history.getByText('Scheduled')).toBeVisible()

  // The page's own actions work: Hold back, then Edit.
  await grace.getByRole('button', { name: 'Hold back' }).click()
  await expect(grace.getByText('A-01 held back')).toBeVisible()
  await expect(grace.getByRole('button', { name: 'Release for sale' })).toBeVisible()
  await grace.getByRole('button', { name: 'Edit' }).click()
  await expect(grace.getByRole('dialog', { name: 'Edit A-01' })).toBeVisible()
  await grace.keyboard.press('Escape')
  await grace.getByRole('link', { name: 'Units', exact: true }).click()
  await expect(grace).toHaveURL(/\/sales\/units\?.*project=/)

  // A unit that isn't there says so and offers no retry.
  await grace.goto('/sales/units/01a25172-0000-7000-8000-000000000000')
  await expect(grace.getByRole('alert')).toContainText(
    "This unit isn't here. It may be in a project you can't see.",
  )
  await expect(grace.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await expectNoSidewaysScroll(grace)

  // Dark mode: the page reads the same.
  await useDark(grace)
  await grace.goto(`/sales/units?project=${victoria}&view=list`)
  await expectTheme(grace, 'dark')
})

test("a viewer's unit page has no actions, and the server refuses a change", async ({
  fixture,
  signIn,
}) => {
  const ngozi = await signIn('landLegal')
  await ngozi.goto(`/sales/units?project=${fixture.projects[VICTORIA]}&view=list`)
  await ngozi.getByRole('button', { name: /^A-01\b/ }).click()
  await ngozi
    .getByRole('dialog', { name: 'Unit A-01' })
    .getByRole('link', { name: 'Open unit' })
    .click()
  await expect(ngozi.getByRole('heading', { name: 'Unit A-01', level: 1 })).toBeVisible()
  for (const name of ['Edit', 'Hold back', 'Release for sale', 'More actions']) {
    await expect(ngozi.getByRole('button', { name })).toHaveCount(0)
  }
  const id = new URL(ngozi.url()).pathname.split('/').pop()
  const unit = await api<{ version: number }>(ngozi, 'sales/units/get', { id })
  const out = await tryApi(ngozi, 'sales/units/update', {
    id,
    expectedVersion: unit.version,
    notes: 'x',
  })
  expect(out.ok).toBe(false)
  expect(out.status).toBe(403)
})

test("Owner: archive with Undo, the archived row, Restore, and the menu is the owner's alone", async ({
  fixture,
  signIn,
}) => {
  const owner = await signIn('owner')
  await owner.goto(`/sales/units?project=${fixture.projects[VICTORIA]}`)
  await owner.getByRole('button', { name: /^A-03,/ }).click()
  const sheet = owner.getByRole('dialog', { name: 'Unit A-03' })
  await sheet.getByRole('button', { name: 'More actions' }).click()
  await owner.getByRole('menuitem', { name: 'Archive unit' }).click()
  await expect(owner.getByText('A-03 archived')).toBeVisible()
  await owner.getByRole('button', { name: 'Undo' }).click()
  await expect(owner.getByText('A-03 restored')).toBeVisible()

  // Archive again, and find it under Archived in the list.
  await sheet.getByRole('button', { name: 'More actions' }).click()
  await owner.getByRole('menuitem', { name: 'Archive unit' }).click()
  await expect(owner.getByText('A-03 archived').first()).toBeVisible()
  await owner.keyboard.press('Escape')
  await owner.goto(`/sales/units?project=${fixture.projects[VICTORIA]}&view=list&status=archived`)
  await expect(owner.getByText('1 unit')).toBeVisible()
  await owner.getByRole('button', { name: /^A-03\b/ }).click()
  const archived = owner.getByRole('dialog', { name: 'Unit A-03' })
  await expect(archived).toContainText('This unit is archived. Restore it to sell or change it.')
  await expect(archived.getByRole('button', { name: 'Edit' })).toHaveCount(0)
  await archived.getByRole('button', { name: 'More actions' }).click()
  await owner.getByRole('menuitem', { name: 'Restore unit' }).click()
  await expect(owner.getByText('A-03 restored').first()).toBeVisible()
  // The archived unit's number stays taken while it is archived; restored it is a unit again.
  await owner.goto(`/sales/units?project=${fixture.projects[VICTORIA]}`)
  await expect(owner.getByText('60 available')).toBeVisible()
})

test('Unit types: rename and resize, a taken name, remove only an unused type, Units keep their size', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const victoria = fixture.projects[VICTORIA]
  await api(grace, 'sales/unitTypes/create', {
    projectId: victoria,
    name: 'Spare plot',
    kind: 'plot',
    sizeSqm: '450',
  })
  await grace.goto(`/sales/units?project=${victoria}`)
  await grace.getByRole('button', { name: 'Unit types' }).click()
  const sheet = grace.getByRole('dialog', { name: 'Unit types' })
  await expect(sheet.getByText('New types are added with their units in Add units.')).toBeVisible()
  await expect(sheet).toContainText('House · 3 bed · 180 m² · 40 units')
  await expect(sheet).toContainText('House · 4 bed · 220 m² · 20 units')
  await expect(sheet).toContainText('Plot · 450 m² · 0 units')
  // Only the type nobody uses can be removed.
  await expect(sheet.getByRole('button', { name: 'Remove' })).toHaveCount(1)

  const row = sheet.getByRole('listitem').filter({ hasText: '3-bed terrace' })
  await row.getByRole('button', { name: 'Edit' }).click()
  await expect(row.getByText('Units already added keep their size.')).toBeVisible()
  await row.getByLabel('Name').fill('4-bed terrace')
  await row.getByRole('button', { name: 'Save type' }).click()
  await expect(row.getByRole('alert')).toHaveText(
    '4-bed terrace is already a unit type in this project.',
  )
  await row.getByLabel('Name').fill('')
  await row.getByRole('button', { name: 'Save type' }).click()
  await expect(row.getByText(/name/i).first()).toBeVisible()
  await row.getByLabel('Name').fill('3-bed terrace (Phase 2)')
  await row.getByLabel('Size (m²)').fill('185.5')
  await row.getByRole('button', { name: 'Save type' }).click()
  await expect(grace.getByText('3-bed terrace (Phase 2) saved')).toBeVisible()
  await expect(sheet).toContainText('House · 3 bed · 185.5 m² · 40 units')
  // Existing units keep their own size.
  await sheet.getByRole('button', { name: 'Close' }).click()
  await grace.getByRole('button', { name: /^A-02,/ }).click()
  await expect(grace.getByRole('dialog', { name: 'Unit A-02' })).toContainText('180 m²')
  await grace.keyboard.press('Escape')

  await grace.getByRole('button', { name: 'Unit types' }).click()
  const spare = sheet.getByRole('listitem').filter({ hasText: 'Spare plot' })
  await spare.getByRole('button', { name: 'Edit' }).click()
  await spare.getByRole('button', { name: 'Cancel' }).click()
  await spare.getByRole('button', { name: 'Remove' }).click()
  await expect(grace.getByText('Spare plot removed')).toBeVisible()
  await expect(sheet.getByText('Spare plot')).toHaveCount(0)
})

test('Add units: every refusal in place, Preview with a clash and a new block, Back keeps input, Create', async ({
  fixture,
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  const gardens = gardensOf(fixture)
  const type = await api<{ id: string }>(grace, 'sales/unitTypes/create', {
    projectId: gardens,
    name: 'Plot',
    kind: 'plot',
    sizeSqm: '600',
  })
  await api(grace, 'sales/units/bulkCreate', {
    projectId: gardens,
    rows: [{ blockName: 'Block A', from: 'A-02', typeId: type.id }],
  })
  await grace.goto(`/sales/units?project=${gardens}`)
  await visible(grace, 'Add units').click()
  const sheet = grace.getByRole('dialog', { name: 'Add units' })
  await expect(sheet.getByRole('list', { name: 'Steps' })).toContainText('Describe')
  await expect(sheet.getByRole('list', { name: 'Steps' })).toContainText('Preview')
  await expect(sheet.getByRole('list', { name: 'Steps' })).toContainText('Create')
  await expect(sheet.getByText('Nothing is created until you confirm.')).toBeVisible()

  // Empty first: the first problem is named and focused.
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(sheet.getByText('Enter the first unit number, like A-01')).toBeVisible()
  await expect(sheet.getByRole('paragraph').filter({ hasText: 'Choose a type' })).toBeVisible()
  const row1 = sheet.getByRole('group', { name: 'Row 1' })

  // A range that runs backwards, too many, and a number in two rows.
  await row1.getByLabel('Block').fill('Block A')
  await row1.getByLabel('From').fill('A-20')
  await row1.getByLabel('To').fill('A-01')
  await row1.getByLabel('Type', { exact: true }).selectOption({ label: 'Plot' })
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(
    sheet.getByText('From and To need the same start and a number at the end, like A-01 and A-20.'),
  ).toBeVisible()
  await row1.getByLabel('From').fill('A-01')
  await row1.getByLabel('To').fill('A-600')
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(sheet.getByText('Add up to 500 units at a time.').first()).toBeVisible()
  await row1.getByLabel('To').fill('A-04')
  await sheet.getByRole('button', { name: 'Add row' }).click()
  const row2 = sheet.getByRole('group', { name: 'Row 2' })
  await row2.getByLabel('Block').fill('Block D')
  await row2.getByLabel('From').fill('A-03')
  await row2.getByLabel('To').fill('A-05')
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(sheet.getByText('A-03 is in two rows.')).toBeVisible()
  await row2.getByLabel('From').fill('D-01')
  await row2.getByLabel('To').fill('D-02')
  // The new row starts on the last row's type; remove and add rows with the buttons.
  await expect(row2.getByLabel('Type', { exact: true })).toHaveValue(type.id)
  await sheet.getByRole('button', { name: 'Remove row 2' }).click()
  await expect(sheet.getByRole('group', { name: 'Row 2' })).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Add row' }).click()
  await sheet.getByRole('group', { name: 'Row 2' }).getByLabel('Block').fill('Block D')
  await sheet.getByRole('group', { name: 'Row 2' }).getByLabel('From').fill('D-01')
  await sheet.getByRole('group', { name: 'Row 2' }).getByLabel('To').fill('D-02')

  // Preview: 5 would be created, A-02 exists and is skipped, Block D is new.
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(sheet.getByText('5 units will be created')).toBeVisible()
  await expect(sheet.getByText('1 exists · skipped', { exact: false })).toBeVisible()
  await expect(sheet.getByText('New block:')).toContainText('Block D')
  await expect(sheet.getByRole('row', { name: /A-02/ })).toContainText('Exists · skipped')
  await expect(sheet.getByRole('row', { name: /D-01/ })).toContainText('New')
  // Back keeps every row as typed.
  await sheet.getByRole('button', { name: 'Back' }).click()
  await expect(sheet.getByRole('group', { name: 'Row 1' }).getByLabel('To')).toHaveValue('A-04')
  await expect(sheet.getByRole('group', { name: 'Row 2' }).getByLabel('From')).toHaveValue('D-01')
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await sheet.getByRole('button', { name: 'Create 5 units' }).click()
  await expect(grace.getByText('5 units added to E2E Gardens · 1 skipped')).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(grace.getByRole('region', { name: 'Block D' })).toContainText('2 units')
  if (isPhone(testInfo)) await expectNoSidewaysScroll(grace)
})

test('Add units: a Preview with problems moves focus to the first field with one', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto(`/sales/units?project=${gardensOf(fixture)}`)
  await visible(grace, 'Add units').click()
  const sheet = grace.getByRole('dialog', { name: 'Add units' })
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(sheet.getByText('Enter the first unit number, like A-01')).toBeVisible()
  // A person fixing the form lands on From, the first field with a problem.
  await expect(sheet.getByRole('group', { name: 'Row 1' }).getByLabel('From')).toBeFocused()
})

test('Add units: nothing new disables Create, a server refusal keeps the input, a dirty Esc asks', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const gardens = gardensOf(fixture)
  const type = await api<{ id: string }>(grace, 'sales/unitTypes/create', {
    projectId: gardens,
    name: 'Plot',
    kind: 'plot',
    sizeSqm: '600',
  })
  await api(grace, 'sales/units/bulkCreate', {
    projectId: gardens,
    rows: [{ blockName: 'Block A', from: 'A-01', to: 'A-02', typeId: type.id }],
  })
  await grace.goto(`/sales/units?project=${gardens}`)
  await visible(grace, 'Add units').click()
  const sheet = grace.getByRole('dialog', { name: 'Add units' })
  // Pristine: Esc closes without asking.
  await grace.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await visible(grace, 'Add units').click()
  const row = sheet.getByRole('group', { name: 'Row 1' })
  await row.getByLabel('Block').fill('Block A')
  await row.getByLabel('From').fill('A-01')
  await row.getByLabel('To').fill('A-02')
  await row.getByLabel('Type', { exact: true }).selectOption({ label: 'Plot' })
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(sheet.getByRole('status')).toContainText('Nothing new to create')
  await expect(sheet.getByRole('button', { name: 'Nothing new to create' })).toBeDisabled()
  await sheet.getByRole('button', { name: 'Back' }).click()

  // The server says no: the message is above the buttons and every row stays.
  await row.getByLabel('To').fill('A-04')
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(sheet.getByText('2 units will be created')).toBeVisible()
  const fail = await failCall(grace, 'sales/units/bulkCreate')
  await sheet.getByRole('button', { name: 'Create 2 units' }).click()
  await expect(sheet.getByRole('alert')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Create 2 units' })).toBeEnabled()
  await fail.release()
  // Esc with input asks; Keep editing keeps it, Discard closes.
  await grace.keyboard.press('Escape')
  const ask = grace.getByRole('alertdialog', { name: 'Discard your changes?' })
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: 'Keep editing' }).click()
  await expect(sheet.getByRole('button', { name: 'Create 2 units' })).toBeVisible()
  await sheet.getByRole('button', { name: 'Create 2 units' }).click()
  await expect(grace.getByText('2 units added to E2E Gardens')).toBeVisible()
})

test('Add units from Home, with no project chosen: Project first, and offline turns writes off', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto('/sales/units?sheet=add')
  const sheet = grace.getByRole('dialog', { name: 'Add units' })
  await expect(sheet.getByLabel('Project')).toBeVisible()
  const row = sheet.getByRole('group', { name: 'Row 1' })
  await row.getByLabel('Block').fill('Block A')
  await row.getByLabel('From').fill('A-01')
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(sheet.getByRole('paragraph').filter({ hasText: 'Choose a project' })).toBeVisible()
  await sheet.getByLabel('Project').selectOption({ label: GARDENS })
  await expect(sheet.getByRole('paragraph').filter({ hasText: 'Choose a project' })).toHaveCount(0)
  await row.getByLabel('Type', { exact: true }).selectOption({ label: 'New type…' })
  await row.getByLabel('New type name').fill('Plot')
  await row.getByLabel('Size (m²)').last().fill('600')
  // Offline: Preview is off and the sheet says why.
  await grace.context().setOffline(true)
  await expect(sheet.getByRole('button', { name: 'Preview' })).toBeDisabled()
  await expect(sheet.getByText(/offline/i).first()).toBeVisible()
  await grace.context().setOffline(false)
  await expect(sheet.getByRole('button', { name: 'Preview' })).toBeEnabled()
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(sheet.getByText('1 unit will be created')).toBeVisible()
  expect(fixture.projects[GARDENS]).toBeTruthy()
})

test("the unit sheet's loading and error states, and the unit page's Try again", async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const victoria = fixture.projects[VICTORIA]
  await grace.goto(`/sales/units?project=${victoria}`)
  const hold = await holdCall(grace, 'sales/units/get')
  await grace.getByRole('button', { name: /^A-04,/ }).click()
  // The sheet opens at once with a placeholder title, then fills in.
  const sheet = grace.getByRole('dialog', { name: 'Unit' })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Edit' })).toHaveCount(0)
  hold.release()
  await expect(grace.getByRole('dialog', { name: 'Unit A-04' })).toBeVisible()
  await grace.keyboard.press('Escape')

  const fail = await failCall(grace, 'sales/units/get')
  await grace.getByRole('button', { name: /^A-05,/ }).click()
  await expect(grace.getByRole('alert')).toContainText(
    "This unit couldn't load. Check your connection and try again.",
  )
  await fail.release()
  await grace.getByRole('button', { name: 'Try again' }).click()
  await expect(grace.getByRole('dialog', { name: 'Unit A-05' })).toBeVisible()
})
