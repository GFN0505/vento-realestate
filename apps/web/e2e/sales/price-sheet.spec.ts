import { notAskRow } from '../support/not-ask-row'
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
  // Copy link says so, and the clipboard holds the address (desktop: the phone shares instead).
  if (test.info().project.name === 'desktop') {
    await grace.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await sheet.getByRole('button', { name: 'Copy link' }).click()
    await expect(grace.getByText('Link copied')).toBeVisible()
    expect(await grace.evaluate(() => navigator.clipboard.readText())).toBe(address)
  }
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
  await grace.getByRole('option', { name: 'Share price sheet' }).filter(notAskRow).click()
  await expect(grace).toHaveURL(/sheet=price-sheet/)
  const sheet = grace.getByRole('dialog', { name: 'Availability and price sheet' })
  await expect(sheet.getByText(/^Victoria Gardens Phase 2 · /)).toBeVisible()
  // The Units page's own Price sheet button opens the same sheet.
  await grace.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await grace.getByRole('button', { name: 'Price sheet' }).click()
  await expect(sheet).toBeVisible()
})

test('Settings → Sales: an Auditor reads it, the owner tabs through it in order and saves the default finish', async ({
  signIn,
}, testInfo) => {
  const kemi = await signIn('auditor')
  await kemi.goto('/settings/sales')
  await expect(kemi.getByLabel('Default finish')).toBeDisabled()
  await expect(kemi.getByRole('button', { name: 'Save' })).toHaveCount(0)

  test.skip(testInfo.project.name !== 'desktop', 'Tab order is checked with a keyboard')
  const owner = await signIn('owner')
  await owner.goto('/settings/sales')
  await owner.getByLabel('Discount limit').focus()
  for (const label of [
    'FX rate tolerance',
    'Reservation hold',
    'Holds per agent',
    'Offer stands for',
    'Allocation threshold',
    'Default finish',
  ]) {
    await owner.keyboard.press('Tab')
    await expect(owner.getByLabel(label)).toBeFocused()
  }
  await owner.getByLabel('Default finish').selectOption('Semi finished')
  await owner.getByRole('button', { name: 'Save' }).click()
  await expect(owner.getByText('Default finish set to Semi finished')).toBeVisible()
  await owner.reload()
  await expect(owner.getByLabel('Default finish')).toHaveValue('semi_finished')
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
