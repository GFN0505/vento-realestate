import type { Page } from '@playwright/test'
import { projectFilter, toastOf } from '../support/projects'
import { fillEntry, saveButton } from '../support/site-diary'
import {
  addEntries,
  expect,
  feedChip,
  feedEntries,
  openEntryWith,
  openTab,
  PROJECT_NAMES,
  projectOf,
  rpc,
  test,
} from '../support/site-diary-feed'

// J-PRJ-02 steps 4 and 5: reading the diary (the project's Site diary tab and the Site diary
// page) and correcting it (edit within 24 hours, archive, hide a photo). Kunle (project manager,
// Projects delete) reads and moderates; Halima writes. The organization's diary is the seeded
// golden thread, so counts below are the seed's own: Victoria Gardens Phase 2 has 13 entries.

test.setTimeout(120_000)

const PLAIN_PHOTO = new URL('../fixtures/photos/site-plain.jpg', import.meta.url).pathname
const entrySheet = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: 'Saved on the phone' })

// Seeded Halima entry for 3 days ago (the open safety issue). It reached Vento at 17:00 Lagos that
// day, so it is over 48 hours old at any hour. Her newest entry, from yesterday 17:00, is still
// editable until 17:00 today and would make "past the 24-hour window" depend on the time of day.
const OLD_ENTRY = 'Scaffold check before the second-floor blockwork'

type Detail = {
  id: string
  photos: { id: string; hidden: { reason: string } | null }[]
  can: { edit: boolean; archive: boolean; hidePhotos: boolean }
}

test.describe('the project Site diary tab', () => {
  test('groups entries by the day they are for, newest day first, under All', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'diary')

    await expect(feedChip(page, 'All')).toHaveAttribute('aria-pressed', 'true')
    await expect(feedEntries(page)).toHaveCount(13)
    const days = page.getByRole('main').getByRole('heading', { level: 2 })
    expect(await days.count()).toBeGreaterThan(5)
    await expect(days.first()).toHaveText(/^(Today|Yesterday|[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2})$/)
    expect(await days.allTextContents()).toEqual([...new Set(await days.allTextContents())])
    await expect(feedEntries(page).first()).toContainText(/\d{2}:\d{2} · Halima Yusuf · Block/)
  })

  test('shows how an entry arrived: saved offline and synced, and logged late for an earlier day', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'diary')

    await expect(feedEntries(page).filter({ hasText: /Saved offline · synced/ })).toHaveCount(2)
    await expect(feedEntries(page).filter({ hasText: /Logged on .+ for / })).toHaveCount(1)
  })

  test('Delays shows only entries with a delay, and the address keeps the chip', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'diary')

    await feedChip(page, 'Delays').click()

    await expect(page).toHaveURL(/filter=delays/)
    await expect(feedChip(page, 'Delays')).toHaveAttribute('aria-pressed', 'true')
    await expect(feedEntries(page)).toHaveCount(2)
    for (const entry of await feedEntries(page).all()) {
      await expect(entry).toContainText('Delay: materials · full day')
    }
  })

  test('Issues shows the entries that raised one, safety open and quality resolved', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'diary', '&filter=issues')

    await expect(feedChip(page, 'Issues')).toHaveAttribute('aria-pressed', 'true')
    await expect(feedEntries(page)).toHaveCount(2)
    await expect(feedEntries(page).filter({ hasText: 'Safety issue' })).toHaveCount(1)
    await expect(feedEntries(page).filter({ hasText: 'Quality · resolved issue' })).toHaveCount(1)
  })

  test("Mine shows the viewer's own entries: all of Halima's for her, none for Kunle with a way back", async ({
    fixture,
    signIn,
  }) => {
    const id = projectOf(fixture, PROJECT_NAMES.victoria)
    const halima = await signIn('engineer')
    await openTab(halima, id, 'diary', '&filter=mine')
    await expect(feedEntries(halima)).toHaveCount(13)

    const kunle = await signIn('pm')
    await openTab(kunle, id, 'diary', '&filter=mine')

    await expect(kunle.getByText("You haven't written an entry here yet.")).toBeVisible()
    await kunle.getByRole('button', { name: 'Show all entries' }).click()
    await expect(feedEntries(kunle)).toHaveCount(13)
    await expect(kunle).not.toHaveURL(/filter=/)
  })

  test('pages by 20 from the server: 23 entries read 1–20 then 21–23', async ({
    fixture,
    signIn,
  }) => {
    const id = projectOf(fixture, PROJECT_NAMES.victoria)
    const page = await signIn('pm')
    await page.goto('/')
    await addEntries(page, id, 10)
    await openTab(page, id, 'diary')

    await expect(feedEntries(page)).toHaveCount(20)
    await expect(page.getByRole('navigation', { name: 'Pages' })).toContainText('1–20 of 23')
    await expect(page.getByRole('button', { name: 'Previous' })).toBeDisabled()
    await page.getByRole('button', { name: 'Next' }).click()

    await expect(page).toHaveURL(/listPage=2/)
    await expect(feedEntries(page)).toHaveCount(3)
    await expect(page.getByRole('navigation', { name: 'Pages' })).toContainText('21–23 of 23')
    await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  test('says so when the project has no entries yet, with a way to add the first', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.abuja), 'diary')

    await expect(
      page.getByText('No diary entries on this project yet. Add the first one from site.'),
    ).toBeVisible()
    await expect(page.getByRole('link', { name: 'Add diary entry' }).first()).toBeVisible()
  })

  test('shows the load error with Try again when the diary cannot be fetched, then recovers', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    let fail = true
    await page.route('**/rpc/projects/diary/list*', (route) =>
      fail ? route.abort('failed') : route.continue(),
    )

    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'diary')

    await expect(
      page.getByText("The site diary couldn't load. Check your connection and try again."),
    ).toBeVisible()
    fail = false
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(feedEntries(page)).toHaveCount(13)
  })
})

test.describe('the entry sheet', () => {
  test('shows when it was saved on the phone, who wrote it, and where the phone was', async ({
    fixture,
    signIn,
  }) => {
    const id = projectOf(fixture, PROJECT_NAMES.victoria)
    const page = await signIn('pm')
    await page.goto('/')
    await addEntries(page, id, 1, {
      work: 'Setting out on Block A with the surveyor.',
      location: { lat: 6.4698, lng: 3.5852, accuracyM: 12, at: new Date().toISOString() },
    })
    await openTab(page, id, 'diary')

    await openEntryWith(page, 'Setting out on Block A')

    const sheet = entrySheet(page)
    await expect(page).toHaveURL(/entry=/)
    await expect(sheet.getByText('Setting out on Block A with the surveyor.')).toBeVisible()
    await expect(sheet.getByText('Saved on the phone')).toBeVisible()
    await expect(sheet.getByText(/6\.4698° N, 3\.5852° E · within 12 m/)).toBeVisible()
    await expect(sheet.getByText('Written by')).toBeVisible()
  })

  test('leaves out a location the phone never gave, and names the delay and its time lost', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'diary', '&filter=delays')

    await openEntryWith(page, 'Delay: materials')

    const sheet = entrySheet(page)
    await expect(sheet.getByText('Materials · Full day')).toBeVisible()
    await expect(sheet.getByText('Location', { exact: true })).toHaveCount(0)
    await expect(sheet.getByText('Waiting for cement; blockwork stopped')).toBeVisible()
  })

  test('opens from a shared address and closes with Back', async ({ fixture, signIn }) => {
    const id = projectOf(fixture, PROJECT_NAMES.victoria)
    const page = await signIn('pm')
    await openTab(page, id, 'diary')
    await openEntryWith(page, 'Halima Yusuf')
    await expect(entrySheet(page)).toBeVisible()
    const address = page.url()

    await page.goBack()

    await expect(entrySheet(page)).toHaveCount(0)
    await page.goto(address)
    await expect(entrySheet(page)).toBeVisible()
  })

  test('closes with Escape and leaves the feed behind it usable', async ({ fixture, signIn }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'diary')
    await openEntryWith(page, 'Halima Yusuf')
    await expect(entrySheet(page)).toBeVisible()

    await page.keyboard.press('Escape')

    await expect(entrySheet(page)).toHaveCount(0)
    await expect(feedEntries(page).first()).toBeVisible()
    await expect(page).not.toHaveURL(/entry=/)
  })

  test('lets the author edit her own entry within 24 hours', async ({ fixture, signIn }) => {
    const id = projectOf(fixture, PROJECT_NAMES.victoria)
    const page = await signIn('engineer')
    await addEntries(page, id, 1, { work: 'Rebar delivered to Block A.', workers: 12 })
    await openTab(page, id, 'diary')
    await openEntryWith(page, 'Rebar delivered to Block A.')

    await entrySheet(page).getByRole('button', { name: 'Edit entry' }).click()
    const form = page.getByRole('form', { name: 'Edit diary entry' })
    await form.getByLabel('Work done').fill('Rebar delivered to Block A and checked.')
    await form.getByRole('button', { name: 'Save changes' }).click()

    await expect(toastOf(page, 'Entry updated')).toBeVisible()
    await expect(
      entrySheet(page).getByText('Rebar delivered to Block A and checked.'),
    ).toBeVisible()
  })

  test('shows the edit form a problem when the work done is emptied', async ({
    fixture,
    signIn,
  }) => {
    const id = projectOf(fixture, PROJECT_NAMES.victoria)
    const page = await signIn('engineer')
    await addEntries(page, id, 1, { work: 'Gate fixed at the site entrance.' })
    await openTab(page, id, 'diary')
    await openEntryWith(page, 'Gate fixed at the site entrance.')
    await entrySheet(page).getByRole('button', { name: 'Edit entry' }).click()
    const form = page.getByRole('form', { name: 'Edit diary entry' })

    await form.getByLabel('Work done').fill('')
    await form.getByRole('button', { name: 'Save changes' }).click()

    await expect(form.getByText('Say what was done today')).toBeVisible()
    await expect(toastOf(page, 'Entry updated')).toHaveCount(0)
  })

  test('makes an entry over a day old read-only: no Edit for its author, and the way to correct it', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('engineer')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'diary')

    await openEntryWith(page, OLD_ENTRY)

    const sheet = entrySheet(page)
    await expect(
      sheet.getByText('This entry is over a day old. Add a new entry to correct it.'),
    ).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Edit entry' })).toHaveCount(0)
  })

  test("gives someone without Projects delete no Edit, Archive or Hide on another person's old entry", async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('author')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'diary')

    await openEntryWith(page, 'Halima Yusuf')

    const sheet = entrySheet(page)
    await expect(sheet.getByText('Saved on the phone')).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Edit entry' })).toHaveCount(0)
    await expect(sheet.getByRole('button', { name: 'Archive entry' })).toHaveCount(0)
    await expect(sheet.getByRole('button', { name: /^Hide photo/ })).toHaveCount(0)
  })

  test('refuses an edit the server sees as too late, even from a stale sheet', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('engineer')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'diary')
    await openEntryWith(page, OLD_ENTRY)
    const id = new URL(page.url()).searchParams.get('entry')

    const result = await rpc<{ code?: string }>(page, 'projects/diary/update', {
      id,
      expectedVersion: 1,
      workDone: 'Changing history.',
    })

    expect(result.code).toBeDefined()
  })

  test('archives at once with Undo, and Undo puts the entry back in the feed', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'diary')
    await expect(feedEntries(page)).toHaveCount(13)
    await openEntryWith(page, 'Halima Yusuf')

    await entrySheet(page).getByRole('button', { name: 'Archive entry' }).click()

    await expect(toastOf(page, 'Site diary entry archived')).toBeVisible()
    await expect(entrySheet(page)).toHaveCount(0)
    await expect(feedEntries(page)).toHaveCount(12)
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(toastOf(page, 'Site diary entry restored')).toBeVisible()
    await expect(feedEntries(page)).toHaveCount(13)
  })

  test("lets the project manager archive an engineer's entry that is past the author's window", async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openTab(page, projectOf(fixture, PROJECT_NAMES.victoria), 'diary')
    await openEntryWith(page, OLD_ENTRY)

    await expect(entrySheet(page).getByRole('button', { name: 'Archive entry' })).toBeVisible()
    await expect(entrySheet(page).getByRole('button', { name: 'Edit entry' })).toHaveCount(0)
  })
})

test.describe('hiding a photo', () => {
  async function openEntryWithPhotos(page: Page, projectId: string) {
    await openTab(page, projectId, 'diary')
    await openEntryWith(page, 'Halima Yusuf')
    await expect(entrySheet(page).getByRole('img', { name: /^Site photo 1 of 2/ })).toBeVisible()
  }

  async function detailOf(page: Page): Promise<Detail> {
    const id = new URL(page.url()).searchParams.get('entry')
    return rpc<Detail>(page, 'projects/diary/get', { id })
  }

  test('asks for a reason first, then shows "Photo hidden" with the reason and Restore', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openEntryWithPhotos(page, projectOf(fixture, PROJECT_NAMES.victoria))
    await entrySheet(page).getByRole('button', { name: 'Hide photo 1' }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Hide this photo?' })

    await dialog.getByRole('button', { name: 'Hide photo', exact: true }).click()
    await expect(
      dialog.getByText('Say why you’re hiding it, e.g. a worker’s face is visible'),
    ).toBeVisible()
    await dialog.getByLabel('Reason').fill('A worker’s face is visible')
    await dialog.getByRole('button', { name: 'Hide photo', exact: true }).click()

    await expect(toastOf(page, 'Photo hidden')).toBeVisible()
    const sheet = entrySheet(page)
    await expect(sheet.getByText('Photo hidden · A worker’s face is visible')).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Restore photo 1' })).toBeVisible()
    await expect(sheet.getByRole('img', { name: /^Site photo 1 of 2/ })).toHaveCount(0)
    await expect(sheet.getByRole('img', { name: /^Site photo 2 of 2/ })).toBeVisible()
  })

  test('never links a hidden photo, and links it again once restored', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openEntryWithPhotos(page, projectOf(fixture, PROJECT_NAMES.victoria))
    const [first] = (await detailOf(page)).photos
    if (!first) throw new Error('the seeded entry has no photo')
    await entrySheet(page).getByRole('button', { name: 'Hide photo 1' }).click()
    await page.getByLabel('Reason').fill('Wrong site')
    await page.getByRole('button', { name: 'Hide photo', exact: true }).click()
    await expect(toastOf(page, 'Photo hidden')).toBeVisible()

    const hidden = await rpc<{ url?: string; code?: string }>(page, 'projects/diary/photoLink', {
      photoId: first.id,
      disposition: 'inline',
    })
    await entrySheet(page).getByRole('button', { name: 'Restore photo 1' }).click()
    await expect(toastOf(page, 'Photo restored')).toBeVisible()
    const restored = await rpc<{ url?: string }>(page, 'projects/diary/photoLink', {
      photoId: first.id,
      disposition: 'inline',
    })

    expect(hidden.url).toBeUndefined()
    expect(hidden.code).toBeDefined()
    expect(restored.url).toMatch(/^https?:/)
    await expect(entrySheet(page).getByRole('img', { name: /^Site photo 1 of 2/ })).toBeVisible()
  })

  test('takes a hidden photo out of the feed thumbnails, and Undo brings it back', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openEntryWithPhotos(page, projectOf(fixture, PROJECT_NAMES.victoria))
    const feedRow = feedEntries(page).filter({ hasText: 'Halima Yusuf' }).first()
    await entrySheet(page).getByRole('button', { name: 'Hide photo 1' }).click()
    await page.getByLabel('Reason').fill('Not our site')
    await page.getByRole('button', { name: 'Hide photo', exact: true }).click()
    await expect(toastOf(page, 'Photo hidden')).toBeVisible()

    await entrySheet(page).getByRole('button', { name: 'Close' }).click()
    await expect(entrySheet(page)).toHaveCount(0)
    await expect(feedRow.getByRole('img')).toHaveCount(1)
    await page.getByRole('button', { name: 'Undo' }).click()

    await expect(toastOf(page, 'Photo restored')).toBeVisible()
    await expect(feedRow.getByRole('img')).toHaveCount(2)
  })

  test('lets a project manager restore a photo someone else hid', async ({ fixture, signIn }) => {
    const id = projectOf(fixture, PROJECT_NAMES.victoria)
    const halima = await signIn('engineer')
    await openTab(halima, id, 'diary')
    await openEntryWith(halima, 'Halima Yusuf')
    await halima.getByRole('button', { name: 'Hide photo 1' }).click()
    await halima.getByLabel('Reason').fill('A face is visible')
    await halima.getByRole('button', { name: 'Hide photo', exact: true }).click()
    await expect(toastOf(halima, 'Photo hidden')).toBeVisible()
    const kunle = await signIn('pm')
    await openTab(kunle, id, 'diary')
    await openEntryWith(kunle, 'Halima Yusuf')
    await expect(kunle.getByText('Photo hidden · A face is visible')).toBeVisible()

    await kunle.getByRole('button', { name: 'Restore photo 1' }).click()

    await expect(toastOf(kunle, 'Photo restored')).toBeVisible()
    await expect(entrySheet(kunle).getByRole('img', { name: /^Site photo 1 of 2/ })).toBeVisible()
  })

  test('does not let the author restore a photo the project manager hid, and it stays hidden', async ({
    fixture,
    signIn,
  }) => {
    const id = projectOf(fixture, PROJECT_NAMES.victoria)
    const tunde = await signIn('author')
    await openTab(tunde, id, 'diary')
    await tunde.getByRole('link', { name: 'Add diary entry' }).first().click()
    await fillEntry(tunde, { work: 'Photographed the new gate.', workers: 4 })
    await tunde.getByLabel('Pick photos').setInputFiles(PLAIN_PHOTO)
    await expect(tunde.getByRole('img', { name: 'Site shot 1 of this entry' })).toBeVisible()
    await saveButton(tunde).click()
    await expect(toastOf(tunde, 'Entry saved')).toBeVisible()
    await openTab(tunde, id, 'diary')
    await openEntryWith(tunde, 'Photographed the new gate.')
    const photo = (await detailOf(tunde)).photos[0]
    if (!photo) throw new Error('the new entry has no photo')
    const kunle = await signIn('pm')
    await kunle.goto('/')
    await rpc(kunle, 'projects/diary/hidePhoto', { photoId: photo.id, reason: 'A face is visible' })
    await tunde.reload()
    const sheet = entrySheet(tunde)
    await expect(sheet.getByText('Photo hidden · A face is visible')).toBeVisible()

    await sheet.getByRole('button', { name: 'Restore photo 1' }).click()

    await expect(toastOf(tunde, /^Only .+ can /)).toBeVisible()
    await expect(sheet.getByText('Photo hidden · A face is visible')).toBeVisible()
    expect((await detailOf(tunde)).photos[0]?.hidden?.reason).toBe('A face is visible')
    const byKunle = await rpc<{ photos: Detail['photos'] }>(kunle, 'projects/diary/restorePhoto', {
      photoId: photo.id,
    })
    expect(byKunle.photos[0]?.hidden).toBeNull()
  })

  test('lets the author hide a photo of her own entry within 24 hours, and restore it herself', async ({
    fixture,
    signIn,
  }) => {
    const id = projectOf(fixture, PROJECT_NAMES.victoria)
    const tunde = await signIn('author')
    await openTab(tunde, id, 'diary')
    await tunde.getByRole('link', { name: 'Add diary entry' }).first().click()
    await fillEntry(tunde, { work: 'Photographed the water tank.', workers: 2 })
    await tunde.getByLabel('Pick photos').setInputFiles(PLAIN_PHOTO)
    await expect(tunde.getByRole('img', { name: 'Site shot 1 of this entry' })).toBeVisible()
    await saveButton(tunde).click()
    await expect(toastOf(tunde, 'Entry saved')).toBeVisible()
    await openTab(tunde, id, 'diary')
    await openEntryWith(tunde, 'Photographed the water tank.')

    await tunde.getByRole('button', { name: 'Hide photo 1' }).click()
    await tunde.getByLabel('Reason').fill('Wrong site')
    await tunde.getByRole('button', { name: 'Hide photo', exact: true }).click()
    await expect(toastOf(tunde, 'Photo hidden')).toBeVisible()
    await tunde.getByRole('button', { name: 'Restore photo 1' }).click()

    await expect(toastOf(tunde, 'Photo restored')).toBeVisible()
  })
})

test.describe('the Site diary page', () => {
  test('lists entries across projects, each naming its project, under a count', async ({
    signIn,
  }) => {
    const page = await signIn('pm')

    await page.goto('/diary')

    await expect(page.getByRole('heading', { name: 'Site diary', level: 1 })).toBeVisible()
    await expect(page.getByText('18 entries')).toBeVisible()
    await expect(feedEntries(page).filter({ hasText: PROJECT_NAMES.parkview })).toHaveCount(3)
    await expect(feedEntries(page).filter({ hasText: PROJECT_NAMES.lekki })).toHaveCount(2)
    await expect(feedEntries(page).filter({ hasText: PROJECT_NAMES.victoria })).toHaveCount(13)
  })

  test('follows the project filter: one project narrows the list and the count, and All brings it back', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await page.goto('/diary')
    await expect(page.getByText('18 entries')).toBeVisible()

    await projectFilter(page).selectOption({ label: PROJECT_NAMES.lekki })

    await expect(page).toHaveURL(new RegExp(`project=${projectOf(fixture, PROJECT_NAMES.lekki)}`))
    await expect(page.getByText('2 entries', { exact: true })).toBeVisible()
    await expect(feedEntries(page)).toHaveCount(2)
    await expect(feedEntries(page).filter({ hasText: PROJECT_NAMES.parkview })).toHaveCount(0)
    await projectFilter(page).selectOption({ label: 'All projects' })
    await expect(page.getByText('18 entries')).toBeVisible()
  })

  test('opens from the project filter in the address and keeps the chips', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')

    await page.goto(`/diary?project=${projectOf(fixture, PROJECT_NAMES.victoria)}&filter=delays`)

    await expect(feedChip(page, 'Delays')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('2 entries with delays')).toBeVisible()
    await expect(feedEntries(page)).toHaveCount(2)
  })

  test("limits Halima to her one project: the page never lists the others'", async ({ signIn }) => {
    const page = await signIn('engineer')

    await page.goto('/diary')

    await expect(feedEntries(page)).toHaveCount(13)
    await expect(feedEntries(page).filter({ hasText: PROJECT_NAMES.parkview })).toHaveCount(0)
    await expect(feedEntries(page).filter({ hasText: PROJECT_NAMES.lekki })).toHaveCount(0)
  })

  test('opens an entry in a sheet over the page and shows the Resolve button for its issue', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await page.goto('/diary?filter=issues')

    await openEntryWith(page, 'Safety issue')

    const sheet = entrySheet(page)
    await expect(sheet.getByRole('region', { name: 'Issue' })).toContainText(
      'Scaffold on Block B missing toe boards',
    )
    await expect(sheet.getByRole('button', { name: 'Resolve' })).toBeVisible()
  })
})
