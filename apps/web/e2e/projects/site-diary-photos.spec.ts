import { readFileSync } from 'node:fs'
import { isMetadataSegment, jpegSegments } from '../../src/features/site-diary/photos/jpeg-clean'
import {
  expect,
  expectServerTotal,
  fillEntry,
  queueChipAnyState,
  saveButton,
  serverEntries,
  test,
} from '../support/site-diary'

// J-PRJ-02 photos (decision 0032): compressed on the phone, only time and place kept, a photo the
// server refuses can be sent without. Fixtures: a camera JPEG with Exif GPS, an Exif-less one.

const photo = (name: string) => new URL(`../fixtures/photos/${name}`, import.meta.url).pathname
const GPS_PHOTO = photo('site-gps.jpg')
const PLAIN_PHOTO = photo('site-plain.jpg')
const PLAIN_BYTES = readFileSync(PLAIN_PHOTO)

/** The metadata segments a JPEG carries (APP1, APP13, COM, MPF), by marker byte. */
function metadataMarkers(bytes: Uint8Array): number[] {
  const walk = jpegSegments(bytes)
  if (!walk) throw new Error('not a readable JPEG')
  return walk.segments.filter((s) => isMetadataSegment(bytes, s)).map((s) => s.marker)
}

type PhotoDetail = {
  photos: { id: string; location: { lat: number; lng: number } | null; locationSource: string }[]
}

async function rpc<T>(page: import('@playwright/test').Page, path: string, input: unknown) {
  return page.evaluate(
    async ({ path, input }) => {
      const response = await fetch(`/rpc/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ json: input }),
      })
      return ((await response.json()) as { json: unknown }).json
    },
    { path, input },
  ) as Promise<T>
}

test('the fixture photo does carry Exif GPS, a comment and an IPTC block before the phone cleans it', () => {
  const markers = metadataMarkers(readFileSync(GPS_PHOTO))

  expect(markers).toEqual(expect.arrayContaining([0xe1, 0xed, 0xfe]))
  expect(metadataMarkers(PLAIN_BYTES)).toEqual([])
})

test('a photo with Exif GPS reaches Vento stripped of Exif, IPTC and comments, with its place kept as data', async ({
  halima: page,
}) => {
  await page.goto('/diary/new')
  await fillEntry(page, { work: 'Photographed the Block C columns.', workers: 22 })
  await page.getByLabel('Pick photos').setInputFiles(GPS_PHOTO)
  await expect(page.getByRole('img', { name: 'Site shot 1 of this entry' })).toBeVisible()
  await expect(page.getByText('No location')).toHaveCount(0)

  await saveButton(page).click()
  await expectServerTotal(page, 1)

  const { items } = await serverEntries(page)
  const entry = items[0]
  if (!entry) throw new Error('the entry did not reach Vento')
  expect(entry.photoCount).toBe(1)
  const detail = await rpc<PhotoDetail>(page, 'projects/diary/get', { id: entry.id })
  const stored = detail.photos[0]
  if (!stored) throw new Error('the entry has no photo')
  expect(stored.locationSource).toBe('photo')
  expect(stored.location?.lat).toBeCloseTo(6.4698, 3)
  expect(stored.location?.lng).toBeCloseTo(3.5852, 3)

  const link = await rpc<{ url: string }>(page, 'projects/diary/photoLink', {
    photoId: stored.id,
    disposition: 'attachment',
  })
  const download = await page.request.get(link.url)
  expect(download.ok()).toBe(true)
  const bytes = new Uint8Array(await download.body())
  expect(Array.from(bytes.subarray(0, 2))).toEqual([0xff, 0xd8])
  expect(metadataMarkers(bytes)).toEqual([])
  const text = Buffer.from(bytes).toString('latin1')
  expect(text).not.toContain('Exif')
  expect(text).not.toContain('Shot on site phone')
})

test('a photo with no location is flagged "No location" and still saves', async ({
  halima: page,
}) => {
  await page.goto('/diary/new')
  await fillEntry(page, { work: 'Photographed the gate.', workers: 3 })

  await page.getByLabel('Pick photos').setInputFiles(PLAIN_PHOTO)

  await expect(page.getByRole('img', { name: 'Site shot 1 of this entry' })).toBeVisible()
  await expect(page.getByText('No location')).toBeVisible()
  await saveButton(page).click()
  await expectServerTotal(page, 1)
  expect((await serverEntries(page)).items[0]?.photoCount).toBe(1)
})

test('an 11th photo is refused with a reason and the entry keeps 10', async ({ halima: page }) => {
  await page.goto('/diary/new')
  const eleven = Array.from({ length: 11 }, (_, i) => ({
    name: `site-${i + 1}.jpg`,
    mimeType: 'image/jpeg',
    buffer: PLAIN_BYTES,
  }))

  await page.getByLabel('Pick photos').setInputFiles(eleven)

  await expect(page.getByText('Add up to 10 photos to one entry.')).toBeVisible()
  await expect(page.getByText('10 of 10')).toBeVisible()
  await expect(page.getByRole('img', { name: /^Site shot \d+ of this entry$/ })).toHaveCount(10)
  await expect(page.getByRole('button', { name: 'Camera' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Gallery' })).toBeDisabled()
})

test('a photo the server refuses stays in the queue with its reason, and Send without this photo sends the entry', async ({
  halima: page,
}) => {
  test.slow()
  let refuse = true
  await page.route('**/rpc/files/completeUpload*', async (route) => {
    if (!refuse) return route.continue()
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        json: {
          defined: true,
          code: 'BAD_REQUEST',
          status: 400,
          message: 'This photo still carries camera details.',
          data: { reason: 'file_metadata' },
        },
        meta: [],
      }),
    })
  })
  await page.goto('/diary/new')
  await fillEntry(page, { work: 'Photographed the foundation.', workers: 9 })
  await page.getByLabel('Pick photos').setInputFiles(PLAIN_PHOTO)
  await expect(page.getByRole('img', { name: 'Site shot 1 of this entry' })).toBeVisible()
  await saveButton(page).click()

  // The refusal can land before the click, turning the chip rose ("1 not sent").
  await queueChipAnyState(page, 1).click()
  const sheet = page.getByRole('dialog', { name: 'Waiting to sync' })
  // The upload retries a few times before the photo is called refused.
  await expect(
    sheet.getByText("One photo couldn't be sent. Send the entry without it, or remove the entry."),
  ).toBeVisible({ timeout: 60_000 })
  expect((await serverEntries(page)).total).toBe(0)

  refuse = false
  await sheet.getByRole('button', { name: 'Send without this photo' }).click()

  await expectServerTotal(page, 1)
  const { items, total } = await serverEntries(page)
  expect(total).toBe(1)
  expect(items[0]).toMatchObject({ workDone: 'Photographed the foundation.', photoCount: 0 })
})

test.describe('on a 375 px phone', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('the form fits the screen and its main targets are at least 44 px tall', async ({
    halima: page,
  }) => {
    await page.goto('/diary/new')
    await expect(page.getByRole('heading', { name: 'New diary entry' })).toBeVisible()

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
    for (const name of ['Save entry', 'Camera', 'Gallery', 'Site-wide', 'Materials']) {
      const box = await page.getByRole('button', { name, exact: true }).boundingBox()
      expect(box?.height, `${name} height`).toBeGreaterThanOrEqual(44)
    }
  })
})
