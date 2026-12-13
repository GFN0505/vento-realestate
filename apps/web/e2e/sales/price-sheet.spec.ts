import { expect, test, visible } from '../support/sales'

// J-SAL-10 (Sales slice 3): Grace sends what's left and the prices. The sheet shows the counts
// the list stands on, the PDF downloads, and a share link opens for anyone without signing in:
// home types, prices and units left, never unit numbers, sizes or buyers. Turning the link off
// closes it at once; Undo brings the same address back.

test.setTimeout(120_000)

const VG = 'Victoria Gardens Phase 2'

test('Grace previews the price sheet, downloads it and shares a link she can turn off', async ({
  fixture,
  signIn,
  playwright,
  baseURL,
}) => {
  const projectId = fixture.projects[VG]
  if (!projectId) throw new Error(`${VG} is missing`)
  const grace = await signIn('sales')

  await grace.goto(`/sales/units?project=${projectId}`)
  await visible(grace, 'Price sheet').click()
  const sheet = grace.getByRole('dialog', { name: 'Availability and price sheet' })
  await expect(
    sheet.getByText(/^Victoria Gardens Phase 2 · \d+ of \d+ units available · prices as at/),
  ).toBeVisible()
  await expect(sheet.getByText(/^From Phase 2 prices, current since/)).toBeVisible()
  // The preview is the document itself, drawn by the server in a sandbox.
  const preview = sheet.frameLocator('iframe[title="Preview: Availability and price sheet"]')
  await expect(preview.getByText('3-bed terrace').first()).toBeVisible()
  await expect(preview.getByText('A-01')).toHaveCount(0)

  // Download PDF: a real PDF, named by the server.
  const [download] = await Promise.all([
    grace.waitForEvent('download'),
    sheet.getByRole('button', { name: 'Download PDF' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^Victoria Gardens Phase 2 price sheet.*\.pdf$/)

  // Create link.
  await sheet.getByRole('button', { name: 'Create link' }).click()
  await expect(
    grace.getByText('Link created. Anyone with it sees available units and prices.'),
  ).toBeVisible()
  const address = await sheet.getByRole('textbox', { name: 'Share link' }).inputValue()
  const path = new URL(address).pathname
  expect(path).toMatch(/^\/p\/[\w-]+$/)

  // The public page, with no cookies: who isn't signed in sees the sheet, and nothing private.
  const stranger = await playwright.request.newContext({ baseURL })
  const page = await stranger.get(path)
  expect(page.status()).toBe(200)
  const html = await page.text()
  expect(html).toContain('<meta name="robots" content="noindex,nofollow">')
  expect(page.headers()['x-robots-tag']).toBe('noindex, nofollow')
  expect(html).toContain('3-bed terrace')
  expect(html).toContain('4-bed terrace')
  // No unit numbers, blocks, sizes or staff, and no Vento Real Estate mark (decision 0045).
  for (const hidden of [
    'A-01',
    'B-01',
    'Block A',
    '180 m',
    'Grace Umeh',
    'Vento Real Estate',
    'ventoerp',
  ]) {
    expect(html.toLowerCase()).not.toContain(hidden.toLowerCase())
  }

  // Turn off link: closed at once, the address answers as if it never existed.
  await sheet.getByRole('button', { name: 'Turn off link' }).click()
  await expect(grace.getByText('Link turned off')).toBeVisible()
  expect((await stranger.get(path)).status()).toBe(404)

  // Undo: the same address works again.
  await grace.getByRole('button', { name: 'Undo' }).click()
  await expect(grace.getByText('Link is on again')).toBeVisible()
  await expect(sheet.getByRole('textbox', { name: 'Share link' })).toHaveValue(address)
  expect((await stranger.get(path)).status()).toBe(200)
  await stranger.dispose()

  // Escape closes the sheet and the URL forgets it, so Back doesn't reopen it.
  await grace.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(grace).not.toHaveURL(/sheet=price-sheet/)
})

test('⌘K opens the price sheet for the project in hand', async ({ fixture, signIn }) => {
  const projectId = fixture.projects[VG]
  if (!projectId) throw new Error(`${VG} is missing`)
  const grace = await signIn('sales')
  await grace.goto(`/sales/units?project=${projectId}`)
  await expect(grace.getByRole('heading', { name: 'Units', level: 1 })).toBeVisible()
  await grace.keyboard.press('ControlOrMeta+K')
  await grace.getByPlaceholder('Type a page or action').fill('price sheet')
  await grace.getByRole('option', { name: 'Share price sheet' }).click()
  await expect(grace).toHaveURL(/sheet=price-sheet/)
  const sheet = grace.getByRole('dialog', { name: 'Availability and price sheet' })
  await expect(sheet.getByText(/^Victoria Gardens Phase 2 · /)).toBeVisible()
})

test('Finance reads the price sheet but has no share link controls', async ({
  fixture,
  signIn,
}) => {
  const projectId = fixture.projects[VG]
  if (!projectId) throw new Error(`${VG} is missing`)
  const aisha = await signIn('finance')
  await aisha.goto(`/sales/units?project=${projectId}&sheet=price-sheet`)
  const sheet = aisha.getByRole('dialog', { name: 'Availability and price sheet' })
  await expect(sheet.getByRole('button', { name: 'Download PDF' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Create link' })).toHaveCount(0)
})
