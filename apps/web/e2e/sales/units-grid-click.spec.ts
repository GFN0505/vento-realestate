import {
  expect,
  expectNoSidewaysScroll,
  expectTheme,
  failCall,
  gardensOf,
  holdCall,
  isPhone,
  seedUnits,
  test,
  tryApi,
  useDark,
  visible,
} from '../support/sales-click'

// Click-through of Sales → Units: the project picker, the grid with its legend and chips, the
// list with search, sort and picking, the empty, loading and error states, Land's block banner,
// and a viewer who can read but not change. 1280 px on desktop, 375 px on the phone project.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

test('Units: the picker, the grid, its legend, the type and status chips, and Back-free sheets', async ({
  fixture,
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  const victoria = fixture.projects['Victoria Gardens Phase 2']

  // All projects: asks which project (question 12), then the pick sets the project.
  await grace.goto('/sales/units')
  await expect(grace.getByText('Pick a project to see its units.')).toBeVisible()
  const projects = grace.getByRole('region', { name: 'Projects' })
  await expect(projects.getByRole('link', { name: /Victoria Gardens Phase 2/ })).toBeVisible()
  await expect(projects.getByRole('link', { name: /Abuja Heights/ })).toContainText('24 blocked')
  await projects.getByRole('link', { name: /Victoria Gardens Phase 2/ }).click()
  await expect(grace).toHaveURL(new RegExp(`project=${victoria}`))

  // The title line and the legend count every status in words.
  await expect(
    grace.getByText('Victoria Gardens Phase 2 · 60 units · 0 sold · 0 reserved · 60 available'),
  ).toBeVisible()
  const legend = grace.getByRole('list', { name: 'Legend' })
  for (const item of [
    'Available · 60',
    'Reserved · 0',
    'Sold · 0',
    'Not released · 0',
    'Blocked · 0',
  ]) {
    await expect(legend.getByText(item)).toBeVisible()
  }
  for (const block of ['Block A', 'Block B', 'Block C']) {
    await expect(grace.getByRole('region', { name: block })).toContainText(
      '20 units · 20 available',
    )
  }
  await expect(
    grace.getByRole('button', { name: 'A-01, ₦90m, Available, 3-bed terrace' }),
  ).toBeVisible()
  await expect(
    grace.getByRole('button', { name: 'C-01, ₦98m, Available, 4-bed terrace' }),
  ).toBeVisible()
  if (isPhone(testInfo)) await expectNoSidewaysScroll(grace)

  // Type chips dim, never hide: all 60 tiles stay, the other type's go faint.
  const types = grace.getByRole('group', { name: 'Type' })
  await types.getByRole('button', { name: '4-bed terrace' }).click()
  await expect(types.getByRole('button', { name: '4-bed terrace' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(grace.getByRole('button', { name: /^A-02,/ })).toHaveAccessibleName(
    /not in this filter$/,
  )
  await expect(grace.getByRole('button', { name: /^C-02,/ })).not.toHaveAccessibleName(
    /not in this filter/,
  )
  await expect(grace.getByRole('button', { name: /^A-02,/ })).toBeVisible()
  await types.getByRole('button', { name: 'All types' }).click()
  await expect(grace.getByRole('button', { name: /^A-02,/ })).not.toHaveAccessibleName(
    /not in this filter/,
  )

  // Status chips: every one is a button; a status nobody has dims every tile.
  const status = grace.getByRole('group', { name: 'Status' })
  for (const chip of [
    'Reserved',
    'Sold',
    'Not released',
    'Blocked',
    'No price',
    'Available',
    'All',
  ]) {
    await status.getByRole('button', { name: chip, exact: true }).click()
    await expect(status.getByRole('button', { name: chip, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  }
  await status.getByRole('button', { name: 'Reserved', exact: true }).click()
  await expect(grace.getByRole('button', { name: /^A-02,/ })).toHaveAccessibleName(
    /not in this filter$/,
  )
  // Archived is the list's chip only.
  await expect(status.getByRole('button', { name: 'Archived', exact: true })).toHaveCount(0)
  await status.getByRole('button', { name: 'All', exact: true }).click()
  await expect(grace).not.toHaveURL(/status=/)

  // Dark: the same grid, with its words.
  await useDark(grace)
  await grace.reload()
  await expectTheme(grace, 'dark')
  await expect(legend.getByText('Available · 60')).toBeVisible()
  await expectNoSidewaysScroll(grace)
})

test('Units: keyboard only, a tile opens the unit sheet, Tab stays inside it and Esc returns to the tile', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto(`/sales/units?project=${fixture.projects['Victoria Gardens Phase 2']}`)
  const tile = grace.getByRole('button', { name: /^B-03,/ })
  await tile.focus()
  await grace.keyboard.press('Enter')
  const sheet = grace.getByRole('dialog', { name: 'Unit B-03' })
  await expect(sheet).toBeVisible()
  await expect(grace).toHaveURL(/unit=/)
  // Tab around: focus never leaves the dialog.
  for (let i = 0; i < 8; i++) {
    await grace.keyboard.press('Tab')
    expect(
      await grace.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null),
    ).toBe(true)
  }
  await grace.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(grace).not.toHaveURL(/unit=/)
  // Back reopens nothing; the browser's Back after opening closes the sheet.
  await tile.click()
  await expect(sheet).toBeVisible()
  await grace.goBack()
  await expect(sheet).toBeHidden()
})

test('Units: Esc on the unit sheet returns focus to the tile it came from, as on Team and the Audit log', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto(`/sales/units?project=${fixture.projects['Victoria Gardens Phase 2']}`)
  const tile = grace.getByRole('button', { name: /^B-03,/ })
  await tile.focus()
  await grace.keyboard.press('Enter')
  const sheet = grace.getByRole('dialog', { name: 'Unit B-03' })
  await expect(sheet).toBeVisible()
  await grace.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(tile).toBeFocused()
})

test('Units list: search, sort, status chips, clear filters, and picking rows to hold back with Undo', async ({
  fixture,
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  const victoria = fixture.projects['Victoria Gardens Phase 2']
  await grace.goto(`/sales/units?project=${victoria}`)
  await grace.getByRole('button', { name: 'List', exact: true }).click()
  await expect(grace).toHaveURL(/view=list/)
  await expect(grace.getByText('60 units')).toBeVisible()
  await expect(grace.getByRole('button', { name: 'Grid', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  )

  // Search narrows; no match says so, and Clear filters brings the list back.
  const search = grace.getByRole('searchbox', { name: 'Search units' })
  await search.fill('B-1')
  await expect(grace.getByText('10 units')).toBeVisible()
  await search.fill('zzz')
  await expect(grace.getByText('No units match these filters.')).toBeVisible()
  await grace.getByRole('button', { name: 'Clear filters' }).click()
  await expect(grace.getByText('60 units')).toBeVisible()
  await expect(grace).not.toHaveURL(/q=/)

  // Sort: Price sorts both ways, the header says which.
  if (!isPhone(testInfo)) {
    const price = grace.getByRole('columnheader', { name: /Price/ })
    await price.getByRole('button').click()
    await expect(price).toHaveAttribute('aria-sort', 'ascending')
    await price.getByRole('button').click()
    await expect(price).toHaveAttribute('aria-sort', 'descending')
    await expect(grace).toHaveURL(/sort=price/)
    await expect(grace).toHaveURL(/dir=desc/)
  }

  // Status chip in the list, including Archived (none yet).
  const status = grace.getByRole('group', { name: 'Status' })
  await status.getByRole('button', { name: 'Archived', exact: true }).click()
  await expect(grace.getByText('No units match these filters.')).toBeVisible()
  await status.getByRole('button', { name: 'All', exact: true }).click()

  // Pick two: the toolbar counts them, Hold back changes both, Undo restores both.
  await search.fill('A-0')
  await expect(grace.getByText('9 units')).toBeVisible()
  await grace.getByRole('checkbox', { name: 'Select A-02' }).check()
  await grace.getByRole('checkbox', { name: 'Select A-03' }).check()
  const bar = grace.getByRole('toolbar', { name: 'Picked units' })
  await expect(bar).toContainText('2 picked')
  await bar.getByRole('button', { name: 'Hold back' }).click()
  await expect(grace.getByText('2 units held back')).toBeVisible()
  await expect(bar).toBeHidden()
  await status.getByRole('button', { name: 'Not released', exact: true }).click()
  await expect(grace.getByText('2 units')).toBeVisible()
  await grace.getByRole('button', { name: 'Undo' }).click()
  await expect(grace.getByText('2 units released for sale')).toBeVisible()
  await expect(grace.getByText('No units match these filters.')).toBeVisible()

  // Select all on the page, then the box again clears the pick.
  await status.getByRole('button', { name: 'All', exact: true }).click()
  if (!isPhone(testInfo)) {
    // Phone cards carry a tick each; the header box is the table's.
    await grace.getByRole('checkbox', { name: 'Select all units on this page' }).check()
    await expect(bar).toContainText('9 picked')
    await grace.getByRole('checkbox', { name: 'Select all units on this page' }).uncheck()
    await expect(bar).toBeHidden()
  }
  // Releasing units that are already for sale says so, and changes nothing.
  await grace.getByRole('checkbox', { name: 'Select A-02' }).check()
  await bar.getByRole('button', { name: 'Release', exact: true }).click()
  await expect(grace.getByText('Already released for sale')).toBeVisible()

  // A row opens the unit sheet in the list too.
  await grace.getByRole('button', { name: /^A-05\b/ }).click()
  await expect(grace.getByRole('dialog', { name: 'Unit A-05' })).toBeVisible()
  await expectNoSidewaysScroll(grace)
})

test('Units: the empty state, the loading skeleton, the error with Try again, and the project with no land', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  const gardens = gardensOf(fixture)

  // No units yet: the one action is Add units.
  await grace.goto(`/sales/units?project=${gardens}`)
  await expect(
    grace.getByText(
      'No units yet. Units are what you sell: plots, houses, flats or shops, each with a price.',
    ),
  ).toBeVisible()
  await visible(grace, 'Add units').click()
  await expect(grace.getByRole('dialog', { name: 'Add units' })).toBeVisible()
  await grace.keyboard.press('Escape')
  await grace.goto(`/sales/units?project=${gardens}&view=list`)
  await expect(grace.getByText('No units yet.', { exact: false })).toBeVisible()

  // Loading: nothing of the grid shows until the answer, then it all does.
  await seedUnits(grace, gardens, { block: 'Block A', from: 'A-01', to: 'A-03' })
  const hold = await holdCall(grace, 'sales/units/grid')
  await grace.goto(`/sales/units?project=${gardens}`)
  await expect(grace.getByRole('region', { name: 'Block A' })).toHaveCount(0)
  await expect(grace.getByRole('list', { name: 'Legend' })).toHaveCount(0)
  hold.release()
  await expect(grace.getByRole('region', { name: 'Block A' })).toBeVisible()
  // A project with units and no land: the amber line, with the way to fix it.
  await expect(
    grace.getByText(`Link the land ${'E2E Gardens'} sits on before selling its units.`),
  ).toBeVisible()
  await expect(grace.getByRole('list', { name: 'Legend' }).getByText('No price · 3')).toBeVisible()

  // Error: the message and Try again; the retry shows the grid.
  const fail = await failCall(grace, 'sales/units/grid')
  await grace.reload()
  await expect(
    grace
      .getByRole('alert')
      .filter({ hasText: "Units couldn't load. Check your connection and try again." }),
  ).toBeVisible()
  await fail.release()
  await grace.getByRole('button', { name: 'Try again' }).click()
  await expect(grace.getByRole('region', { name: 'Block A' })).toBeVisible()
})

test("Units: Land's block shows once per project, on the tiles and in the sheet", async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto(`/sales/units?project=${fixture.projects['Abuja Heights']}`)
  const banner = grace.getByRole('note').filter({ hasText: /blocks new sales on Abuja Heights/ })
  await expect(banner).toBeVisible()
  await expect(banner.getByRole('link', { name: 'View parcel' })).toBeVisible()
  const legend = grace.getByRole('list', { name: 'Legend' })
  await expect(legend.getByText('Blocked · 24')).toBeVisible()
  await expect(legend.getByText('Available · 0')).toBeVisible()
  // Filter by Blocked: every tile matches, none dims.
  await grace
    .getByRole('group', { name: 'Status' })
    .getByRole('button', { name: 'Blocked', exact: true })
    .click()
  await expect(grace.getByRole('button', { name: /^AH-01,/ })).not.toHaveAccessibleName(
    /not in this filter/,
  )
  await grace.getByRole('button', { name: /^AH-01,/ }).click()
  const sheet = grace.getByRole('dialog', { name: 'Unit AH-01' })
  await expect(sheet.getByRole('note')).toContainText('Blocked · caveat on')
  await expect(sheet.getByRole('link', { name: 'View parcel' })).toBeVisible()
  await sheet.getByRole('link', { name: 'View parcel' }).click()
  await expect(grace).toHaveURL(/\/land\/[0-9a-f-]+/)
})

test('Units: a viewer reads the grid and list but has no add, pick or type buttons, and the server refuses', async ({
  fixture,
  signIn,
}) => {
  const ngozi = await signIn('landLegal')
  const victoria = fixture.projects['Victoria Gardens Phase 2']
  await ngozi.goto(`/sales/units?project=${victoria}`)
  await expect(ngozi.getByRole('region', { name: 'Block A' })).toBeVisible()
  await expect(ngozi.getByRole('button', { name: 'Add units' })).toHaveCount(0)
  await expect(ngozi.getByRole('button', { name: 'Unit types' })).toHaveCount(0)
  await ngozi.getByRole('button', { name: /^A-02,/ }).click()
  const sheet = ngozi.getByRole('dialog', { name: 'Unit A-02' })
  await expect(sheet.getByRole('link', { name: 'Open unit' })).toBeVisible()
  for (const name of ['Edit', 'Hold back', 'Release for sale', 'More actions']) {
    await expect(sheet.getByRole('button', { name })).toHaveCount(0)
  }
  await ngozi.keyboard.press('Escape')

  await ngozi.goto(`/sales/units?project=${victoria}&view=list`)
  await expect(ngozi.getByText('60 units')).toBeVisible()
  await expect(ngozi.getByRole('checkbox')).toHaveCount(0)
  await expect(ngozi.getByRole('button', { name: 'Add units' })).toHaveCount(0)

  // The empty project offers a viewer no action either.
  await ngozi.goto(`/sales/units?project=${gardensOf(fixture)}`)
  await expect(ngozi.getByText('No units yet.', { exact: false })).toBeVisible()
  await expect(ngozi.getByRole('button', { name: 'Add units' })).toHaveCount(0)

  // Server side: the same calls are refused, and nothing changes.
  const grid = await ngozi.evaluate(async (project) => {
    const r = await fetch('/rpc/sales/units/grid', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ json: { projectId: project } }),
    })
    return ((await r.json()) as { json: { items: { id: string }[] } }).json.items[0]?.id
  }, victoria)
  expect(grid).toBeTruthy()
  for (const [path, input] of [
    ['sales/units/setReleased', { ids: [grid], released: false }],
    ['sales/units/archive', { id: grid }],
    ['sales/units/bulkCreate', { projectId: victoria, rows: [] }],
    ['sales/unitTypes/create', { projectId: victoria, name: 'X', kind: 'plot', sizeSqm: '1' }],
  ] as const) {
    const out = await tryApi(ngozi, path, input)
    expect(out.ok, path).toBe(false)
    expect(out.status, path).toBeGreaterThanOrEqual(400)
    expect(out.status, path).toBeLessThan(500)
  }
  await ngozi.goto(`/sales/units?project=${victoria}`)
  await expect(ngozi.getByText('60 available')).toBeVisible()
})
