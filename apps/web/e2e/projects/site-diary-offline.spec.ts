import { runCommand } from '../support/sign-in'
import {
  clearOutbox,
  expect,
  expectServerTotal,
  fillEntry,
  HAS_BUILD,
  NEEDS_BUILD,
  openFormOnline,
  queueChip,
  saveButton,
  serverEntries,
  test,
} from '../support/site-diary'

// J-PRJ-02: log a site diary entry from site, with or without signal. Halima Yusuf is a project
// manager limited to Victoria Gardens Phase 2, so the form opens with her one project.
// The offline tests need the production build (the service worker): E2E_BUILD=1 locally.

const GPS_PHOTO = new URL('../fixtures/photos/site-gps.jpg', import.meta.url).pathname

/** The Lagos calendar day, `daysBack` days ago: the form's "today" and its window. */
function lagosDay(daysBack = 0) {
  const day = new Date(Date.now() - daysBack * 86_400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(day)
}

test('Halima adds an entry online and it is in Vento at once', async ({ halima: page }) => {
  await page.goto('/diary/new')
  await expect(page.getByRole('heading', { name: 'New diary entry' })).toBeVisible()
  await expect(page.getByText('Victoria Gardens Phase 2 · Site-wide')).toBeVisible()

  await fillEntry(page, { work: 'Poured the Block C slab.', workers: 42 })
  await saveButton(page).click()

  await expect(page.getByText('Entry saved')).toBeVisible()
  const { items, total } = await serverEntries(page)
  expect(total).toBe(1)
  expect(items[0]).toMatchObject({ workDone: 'Poured the Block C slab.', workers: 42 })
  expect(items[0]?.entryOn).toBe(lagosDay())
})

test.describe('with no signal', () => {
  test.skip(!HAS_BUILD, NEEDS_BUILD)

  test('two entries saved offline wait on the phone, survive a restart, then sync once each and the chip clears', async ({
    halima: page,
    context,
  }) => {
    test.slow()
    let live = page
    await test.step('she adds one entry online, then opens the form once so the phone has it', async () => {
      await openFormOnline(live)
      await fillEntry(live, { work: 'Morning briefing and set-out.', workers: 12 })
      await saveButton(live).click()
      await expect(live.getByText('Entry saved')).toBeVisible()
      await expectServerTotal(live, 1)
    })

    await test.step('with no signal the form says so and saves to the phone', async () => {
      await context.setOffline(true)
      await expect(
        live.getByText('No signal. Entries save on this phone and sync later.'),
      ).toBeVisible()
      await expect(saveButton(live)).toHaveText('Save entry (offline)')

      await fillEntry(live, { work: 'Blockwork on Block C ground floor.', workers: 30 })
      await saveButton(live).click()
      await expect(live.getByText('Saved on phone · will sync when online')).toBeVisible()
      await expect(queueChip(live, 1)).toBeVisible()

      await fillEntry(live, { work: 'Rebar delivered and inspected.', workers: 8 })
      await live.getByLabel('Pick photos').setInputFiles(GPS_PHOTO)
      await expect(live.getByRole('img', { name: 'Site shot 1 of this entry' })).toBeVisible()
      await saveButton(live).click()
      await expect(queueChip(live, 2)).toBeVisible()
    })

    await test.step('after a restart, Vento opens to the diary form with the queue intact', async () => {
      // The signal returns for the page load but the server stays out of reach for saving, so
      // the entries are still waiting. (Opening with no signal at all is its own test below.)
      await context.setOffline(false)
      await context.route('**/rpc/projects/diary/create*', (route) =>
        route.abort('connectionreset'),
      )
      await live.close()
      live = await context.newPage()
      await live.goto('/diary/new')
      await expect(live.getByRole('heading', { name: 'New diary entry' })).toBeVisible()
      await expect(queueChip(live, 2)).toBeVisible()
    })

    await test.step('the queue sheet lists both entries, one with its photo', async () => {
      await queueChip(live, 2).click()
      const sheet = live.getByRole('dialog', { name: 'Waiting to sync' })
      await expect(sheet.getByText('Diary · Site-wide')).toHaveCount(2)
      await expect(sheet.getByText(/Victoria Gardens Phase 2 · 1 photo · /)).toHaveCount(1)
      await expect(sheet.getByText(/Nothing is lost if the app closes/)).toBeVisible()
      await sheet.getByRole('button', { name: 'Done' }).click()
      await expect(sheet).toBeHidden()
    })

    await test.step('the server is reachable again', async () => {
      await context.unroute('**/rpc/projects/diary/create*')
    })

    await test.step('back online, each entry reaches Vento once even when a reply is lost', async () => {
      let lost = 0
      await context.route('**/rpc/projects/diary/create*', async (route) => {
        const sent = await route.fetch()
        if (lost === 0) {
          lost += 1
          // The server kept it, but the phone never heard: the retry carries the same clientId.
          await route.abort('connectionreset')
          return
        }
        await route.fulfill({ response: sent })
      })
      await live.evaluate(() => window.dispatchEvent(new Event('online')))

      await expectServerTotal(live, 3)
      await expect(live.getByRole('button', { name: /waiting to sync$/ })).toBeHidden({
        timeout: 60_000,
      })
      expect(lost).toBe(1)
      const { items, total } = await serverEntries(live)
      expect(total).toBe(3)
      const byText = (text: string) => items.filter((i) => i.workDone === text)
      expect(byText('Blockwork on Block C ground floor.')).toHaveLength(1)
      expect(byText('Rebar delivered and inspected.')).toHaveLength(1)
      expect(byText('Rebar delivered and inspected.')[0]).toMatchObject({
        photoCount: 1,
        queued: true,
        workers: 8,
      })
    })
  })

  // The queue sheet is a lazy chunk the worker has cached: it opens with no signal.
  test('the queue sheet opens with no signal and shows "Waiting for signal"', async ({
    halima: page,
    context,
  }) => {
    await openFormOnline(page)
    await context.setOffline(true)
    await fillEntry(page, { work: 'Saved with no signal.', workers: 4 })
    await saveButton(page).click()
    await expect(queueChip(page, 1)).toBeVisible()

    await queueChip(page, 1).click()

    const sheet = page.getByRole('dialog', { name: 'Waiting to sync' })
    await expect(sheet.getByText('Diary · Site-wide')).toBeVisible()
    await expect(sheet.getByText('Waiting for signal')).toBeVisible()
  })

  // With no signal at all, the cached shell loads its `crossorigin` scripts and styles (the
  // worker ignores `Vary: Origin`) and the offline start reaches the diary form.
  test('restarting with no signal at all opens the diary form with the queue intact', async ({
    halima: page,
    context,
  }) => {
    await openFormOnline(page)
    await context.setOffline(true)
    await fillEntry(page, { work: 'Saved before the phone restarted.', workers: 4 })
    await saveButton(page).click()
    await expect(queueChip(page, 1)).toBeVisible()

    await page.reload()

    await expect(page.getByRole('heading', { name: 'New diary entry' })).toBeVisible()
    await expect(queueChip(page, 1)).toBeVisible()
  })
})

test('signing out with unsynced entries warns first, and the entries stay on the phone', async ({
  halima: page,
}) => {
  await page.route('**/rpc/projects/diary/create*', (route) => route.abort('connectionreset'))
  await page.goto('/diary/new')
  await fillEntry(page, { work: 'Scaffold erected on Block B.', workers: 15 })
  await saveButton(page).click()
  await expect(queueChip(page, 1)).toBeVisible()

  await runCommand(page, 'Sign out')
  const dialog = page.getByRole('alertdialog', { name: "1 entry hasn't synced" })
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByText('If you sign out, it stays on this phone until you sign in again.'),
  ).toBeVisible()
  await dialog.getByRole('button', { name: 'Stay signed in' }).click()
  await expect(dialog).toBeHidden()
  await expect(queueChip(page, 1)).toBeVisible()

  await runCommand(page, 'Sign out')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sign out anyway' }).click()
  await expect(page).toHaveURL(/\/sign-in/)
  const kept = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('vento-site')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const count = open.result.transaction('entries').objectStore('entries').count()
          count.onsuccess = () => resolve(count.result)
        }
      }),
  )
  expect(kept).toBe(1)
  await clearOutbox(page)
})

test.describe('delays', () => {
  test('a half-day delay is kept as 4 hours and a full day as 8', async ({ halima: page }) => {
    await page.goto('/diary/new')
    await fillEntry(page, { work: 'Waited for the cement truck.', workers: 20 })
    await page.getByRole('button', { name: 'Materials', exact: true }).click()
    await page.getByRole('button', { name: 'Half day', exact: true }).click()
    await saveButton(page).click()
    await expect(page.getByText('Entry saved')).toBeVisible()

    await fillEntry(page, { work: 'Heavy rain stopped all work.', workers: 20 })
    await page.getByRole('button', { name: 'Weather', exact: true }).click()
    await page.getByRole('button', { name: 'Full day', exact: true }).click()
    await saveButton(page).click()
    await expect(page.getByText('Entry saved').first()).toBeVisible()

    await expect
      .poll(async () => (await serverEntries(page)).items.map((i) => i.delay))
      .toEqual(
        expect.arrayContaining([
          { reason: 'materials', minutesLost: 240, note: null },
          { reason: 'weather', minutesLost: 480, note: null },
        ]),
      )
  })

  test('a delay with no time lost, or "Other" with no cause, is explained and nothing is saved', async ({
    halima: page,
  }) => {
    await page.goto('/diary/new')
    await fillEntry(page, { work: 'Power was off most of the day.', workers: 10 })
    await page.getByRole('button', { name: 'Other', exact: true }).click()

    await saveButton(page).click()

    await expect(page.getByText('Pick the time lost')).toBeVisible()
    await expect(page.getByText('Say what caused the delay.')).toBeVisible()
    expect((await serverEntries(page)).total).toBe(0)
  })
})

test.describe('the date', () => {
  test('the picker offers today and the 7 days before it, and no older day', async ({
    halima: page,
  }) => {
    await page.goto('/diary/new')
    await page.getByRole('button', { name: 'Change' }).click()

    const options = page.getByLabel('Date').getByRole('option')

    await expect(options).toHaveCount(8)
    await expect(options.first()).toHaveText('Today')
    await expect(options.nth(1)).toHaveText('Yesterday')
    await expect(page.getByLabel('Date')).toHaveValue(lagosDay())
  })

  test('an entry for 7 days ago is accepted for that day', async ({ halima: page }) => {
    await page.goto('/diary/new')
    await fillEntry(page, { work: 'Late note from last week.', workers: 5 })
    await page.getByRole('button', { name: 'Change' }).click()
    await page.getByLabel('Date').selectOption(lagosDay(7))

    await saveButton(page).click()

    await expect(page.getByText('Entry saved')).toBeVisible()
    expect((await serverEntries(page)).items[0]?.entryOn).toBe(lagosDay(7))
  })

  // The form stayed open past midnight: the save is refused and the date says why.
  test('a date that has slipped out of the week by the time of saving is refused with the reason', async ({
    halima: page,
  }) => {
    await page.clock.install({ time: new Date() })
    await page.goto('/diary/new')
    await fillEntry(page, { work: 'Left open overnight.', workers: 5 })
    await page.getByRole('button', { name: 'Change' }).click()
    await page.getByLabel('Date').selectOption(lagosDay(7))
    // The form stayed open past midnight: the oldest day is now 8 days back.
    await page.clock.setSystemTime(new Date(Date.now() + 86_400_000))

    await saveButton(page).click()

    await expect(page.getByText('Pick today or a day in the last week.')).toBeVisible()
    expect((await serverEntries(page)).total).toBe(0)
  })
})

test.describe('issues', () => {
  test('an entry carries one issue, which Vento raises with it', async ({ halima: page }) => {
    await page.goto('/diary/new')
    await fillEntry(page, { work: 'Inspected scaffolding on Block B.', workers: 14 })
    await expect(page.getByRole('button', { name: 'Report an issue' })).toHaveCount(1)
    await page.getByRole('button', { name: 'Report an issue' }).click()
    await expect(page.getByRole('group', { name: 'Kind of issue' })).toHaveCount(1)

    await saveButton(page).click()
    await expect(page.getByText('Pick what kind of issue it is')).toBeVisible()
    await expect(page.getByText('Say what’s wrong, e.g. scaffold missing toe boards')).toBeVisible()

    await page.getByRole('button', { name: 'Safety', exact: true }).click()
    await page.getByLabel("What's wrong?").fill('Scaffold on Block B is missing toe boards.')
    await saveButton(page).click()

    await expect(page.getByText('Entry saved')).toBeVisible()
    const { items } = await serverEntries(page)
    expect(items).toHaveLength(1)
    expect(items[0]?.issue).toMatchObject({ type: 'safety', status: 'open' })
  })
})
