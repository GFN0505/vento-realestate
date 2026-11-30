import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { BEACONS_P0012, expect, PARCELS, parcelOf, test, toastOf } from '../support/land'
import { stubTiles } from '../support/stub-tiles'

// J-LND-04: add or correct a boundary, and see parcels on the map. Plot 22 starts without one,
// so the map reads "4 of 6 parcels have a boundary" (Epe farmland has none either).
test.use({ landSetup: 'no-p0012-boundary' })

const tsv = (rows: readonly (readonly [string, string, string])[]) =>
  rows.map((r) => r.join('\t')).join('\n')

// Admiralty Way plot's beacons (seed) moved 50 m east: about 0.45 ha of the two overlap.
const INTO_ADMIRALTY = tsv([
  ['SC/LA 3021', '552059.98', '712452.48'],
  ['SC/LA 3022', '552163.35', '712456.61'],
  ['SC/LA 3023', '552158.18', '712363.58'],
  ['SC/LA 3024', '552057.92', '712368.75'],
])

// Plot 22's beacons in the wrong columns: in Nigeria, but not in Lagos.
const PLOT_22_SWAPPED = tsv([
  ['SC/LA 4410', '714953.05', '587580.67'],
  ['SC/LA 4411', '714967.57', '587791.58'],
  ['SC/LA 4412', '714829.27', '587844.82'],
  ['SC/LA 4413', '714773.95', '587716.90'],
  ['SC/LA 4414', '714806.45', '587562.69'],
])

// 4410 → 4412 → 4411 → 4413: a bow tie.
const PLOT_22_CROSSED = tsv([
  ['SC/LA 4410', '587580.67', '714953.05'],
  ['SC/LA 4412', '587844.82', '714829.27'],
  ['SC/LA 4411', '587791.58', '714967.57'],
  ['SC/LA 4413', '587716.90', '714773.95'],
])

async function openSheet(page: Page, parcelId: string, name: 'Add boundary' | 'Edit boundary') {
  await page.goto(`/land/${parcelId}?tab=boundary`)
  await page.getByRole('button', { name }).first().click()
  const sheet = page.getByRole('dialog', { name })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('textbox', { name: /^Easting, / }).first()).toBeVisible()
  return sheet
}

async function pasteTable(page: Page, sheet: Locator, text: string, replace = false) {
  await sheet.getByRole('button', { name: 'Paste from Excel' }).click()
  const paste = page.getByRole('dialog', { name: 'Paste from Excel' })
  await paste.getByLabel('Beacon table').fill(text)
  await paste.getByRole('button', { name: 'Use these beacons' }).click()
  if (replace) await page.getByRole('button', { name: 'Replace beacons' }).click()
}

test('a boundary moved onto another parcel warns of the overlap, saves anyway and says so', async ({
  land,
  signIn,
}) => {
  const page = await signIn('landLegal')
  const sheet = await openSheet(page, parcelOf(land, PARCELS.victoriaTract).id, 'Edit boundary')

  await pasteTable(page, sheet, INTO_ADMIRALTY, true)

  await expect(sheet.getByText(/^Overlaps Admiralty Way plot by about 0\.\d\d ha\./)).toBeVisible()
  await expect(sheet.getByRole('link', { name: 'Open it: Admiralty Way plot' })).toHaveAttribute(
    'href',
    new RegExp(parcelOf(land, PARCELS.admiralty).id),
  )
  await sheet.getByRole('button', { name: 'Save boundary' }).click()

  await expect(toastOf(page, 'Boundary saved')).toBeVisible()
  await expect(toastOf(page, /^It overlaps Admiralty Way plot by about/)).toBeVisible()
  await expect(sheet).toBeHidden()
  // The tab says so too, worked out again on read (other parcels change).
  await expect(
    page.getByRole('tabpanel').getByText(/^Overlaps Admiralty Way plot by about/),
  ).toBeVisible()
})

test('easting and northing pasted the wrong way round are caught and swapped back', async ({
  land,
  signIn,
}) => {
  const page = await signIn('landLegal')
  const sheet = await openSheet(page, parcelOf(land, PARCELS.folu).id, 'Add boundary')

  await pasteTable(page, sheet, PLOT_22_SWAPPED)

  await expect(sheet.getByText(/^These beacons aren't in Lagos\./)).toBeVisible()
  await sheet.getByRole('button', { name: 'Swap easting and northing' }).click()
  await expect(sheet.getByRole('textbox', { name: 'Easting, SC/LA 4410' })).toHaveValue('587580.67')
  await expect(sheet.getByText(/^These beacons aren't in Lagos\./)).toHaveCount(0)
  await expect(sheet.getByText(/^4\.18 ha worked out from 5 beacons/)).toBeVisible()
})

test('a boundary that crosses itself says so on the row, and the cursor goes there', async ({
  land,
  signIn,
}) => {
  const page = await signIn('landLegal')
  const sheet = await openSheet(page, parcelOf(land, PARCELS.folu).id, 'Add boundary')

  await pasteTable(page, sheet, PLOT_22_CROSSED)
  await expect(sheet.getByText(/^The boundary crosses itself between/)).toBeVisible()
  await sheet.getByRole('button', { name: 'Save boundary' }).click()

  await expect(sheet.getByRole('textbox', { name: 'Easting, SC/LA 4411' })).toBeFocused()
  await expect(sheet).toBeVisible()
})

test('removing a boundary asks first, then the tab offers to add one again', async ({
  land,
  signIn,
}) => {
  const page = await signIn('landLegal')
  const sheet = await openSheet(page, parcelOf(land, PARCELS.parkview).id, 'Edit boundary')

  await sheet.getByRole('button', { name: 'Remove boundary' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Remove this boundary?' })
  await expect(confirm).toContainText("Parkview Block B's 4 beacons come off the map.")
  await confirm.getByRole('button', { name: 'Remove boundary' }).click()

  await expect(toastOf(page, 'Boundary removed')).toBeVisible()
  await expect(
    page.getByText(
      'No boundary yet. Type or paste the beacons from the survey plan to see this parcel on the map.',
    ),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add boundary' })).toBeVisible()
})

test('the Map view shows the parcels with a boundary, and a parcel picked from the list opens', async ({
  land,
  signIn,
}) => {
  const page = await signIn('landLegal')
  await page.goto('/land')
  await page.getByRole('button', { name: 'Map', exact: true }).click()

  await expect(page).toHaveURL(/view=map/)
  await expect(page.getByRole('region', { name: 'Map of 4 parcels' })).toBeVisible()
  await expect(
    page.getByText(
      "4 of 6 parcels have a boundary. Add the beacons on a parcel's Boundary tab to see the others.",
    ),
  ).toBeVisible()
  // The first view is Lagos, where most of them are; the chip names the one in Abuja.
  await expect(page.getByText('Idu family land is in Abuja Municipal')).toBeVisible()
  await page.getByLabel('Parcel', { exact: true }).selectOption({ label: 'Idu family land' })
  await expect(page).toHaveURL(/sel=[0-9a-f-]{36}/)
  await expect(page.getByText('Blocking sales', { exact: true }).first()).toBeVisible()
  await page.getByRole('link', { name: 'Open parcel' }).click()

  await expect(page).toHaveURL(new RegExp(`/land/${parcelOf(land, PARCELS.idu).id}`))
  await expect(page.getByRole('heading', { name: 'Idu family land', level: 1 })).toBeVisible()
})

test('Sales sees the map and the Boundary tab, but nothing to change them', async ({
  land,
  signIn,
}) => {
  const page = await signIn('sales')
  await page.goto(`/land/${parcelOf(land, PARCELS.parkview).id}?tab=boundary`)

  await expect(
    page.getByRole('region', { name: "Map of Parkview Block B's boundary" }),
  ).toBeVisible()
  await expect(page.getByRole('region', { name: 'Beacons' })).toContainText('SC/LA 5183')
  await expect(page.getByRole('button', { name: /boundary/i })).toHaveCount(0)

  await page.goto(`/land/${parcelOf(land, PARCELS.folu).id}?tab=boundary`)
  await expect(page.getByText('No boundary recorded yet.')).toBeVisible()

  await page.goto('/land?view=map')
  await expect(page.getByRole('region', { name: 'Map of 4 parcels' })).toBeVisible()
})

test('offline, the beacons and the area still work on the device, and Save waits', async ({
  land,
  signIn,
}) => {
  const page = await signIn('landLegal')
  const sheet = await openSheet(page, parcelOf(land, PARCELS.folu).id, 'Add boundary')
  await expect(
    sheet.getByRole('region', { name: "Map of Plot 22, Folu Ayo's boundary" }),
  ).toBeVisible()

  await page.context().setOffline(true)
  await pasteTable(page, sheet, readFileSync(BEACONS_P0012, 'utf8'))

  await expect(sheet.getByText(/^4\.18 ha worked out from 5 beacons/)).toBeVisible()
  await expect(
    sheet.getByText('Map preview needs a connection. The area is worked out on your device.'),
  ).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Save boundary' })).toBeDisabled()
  await page.context().setOffline(false)
  await expect(sheet.getByRole('button', { name: 'Save boundary' })).toBeEnabled()
  await expect(sheet.getByRole('textbox', { name: /^Easting, / })).toHaveCount(5)
})

test('saving over someone else’s change says who made it and keeps the beacons typed', async ({
  land,
  signIn,
  secondSession,
}) => {
  const tract = parcelOf(land, PARCELS.victoriaTract).id
  const page = await signIn('landLegal')
  const sheet = await openSheet(page, tract, 'Edit boundary')
  const other = await secondSession(page)
  const otherSheet = await openSheet(other, tract, 'Edit boundary')

  await otherSheet.getByLabel('Area on survey plan').fill('6.9')
  await otherSheet.getByRole('button', { name: 'Save boundary' }).click()
  await expect(toastOf(other, 'Boundary saved')).toBeVisible()

  await sheet.getByLabel('Area on survey plan').fill('6.75')
  await sheet.getByRole('button', { name: 'Save boundary' }).click()

  await expect(
    sheet.getByText(
      'Ngozi Adeyemi changed this boundary a moment ago. Check the latest, then save again.',
    ),
  ).toBeVisible()
  await expect(sheet.getByLabel('Area on survey plan')).toHaveValue('6.75')
  // Checked against the latest now, the next save goes through.
  await sheet.getByRole('button', { name: 'Save boundary' }).click()
  await expect(toastOf(page, 'Boundary saved')).toBeVisible()
})

test('when the street map fails, the boundary still draws on the grid and says so quietly', async ({
  land,
  signIn,
}) => {
  const page = await signIn('landLegal')
  await stubTiles(page, 'fail')
  await page.goto(`/land/${parcelOf(land, PARCELS.parkview).id}?tab=boundary`)

  await expect(
    page.getByRole('region', { name: "Map of Parkview Block B's boundary" }),
  ).toBeVisible()
  await expect(
    page.getByText("Street map didn't load. The boundary is drawn from the beacons."),
  ).toBeVisible()
  await expect(page.getByRole('region', { name: 'Beacons' })).toContainText('SC/LA 5183')
})
