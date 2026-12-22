import type { Page } from '@playwright/test'
import { projectFilter } from '../support/projects'
import { HOME_GREETING } from '../support/sign-in'
import {
  expect,
  PROJECT_NAMES,
  projectOf,
  QUALITY_ISSUE,
  SAFETY_ISSUE,
  test,
} from '../support/site-diary-feed'

// Projects slice 2 on Home (J-PRJ-02 "Starts from", J-PRJ-06 step 0): the project manager's On
// site today and Open issues tiles, Today on site, and the diary and issue items in the queue;
// and Halima seeing only her project. The seeded diary: Victoria Gardens Phase 2 has an open
// safety issue (3 days) and nothing today; Parkview Residences has two entries today (one with a
// 2-hour power delay) and one yesterday; Lekki Pearl's last entry is 8 days old.

test.setTimeout(120_000)

// Sites rest on Sundays, so nothing is owed for one: "No diary yesterday on …" shows from Tuesday
// to Sunday only. The API reads the same Lagos clock these specs run against.
const YESTERDAY_IS_SUNDAY =
  new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'Africa/Lagos' }).format(
    new Date(Date.now() - 86_400_000),
  ) === 'Sunday'

async function openHome(page: Page) {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
}

const queue = (page: Page) => page.getByRole('list', { name: 'Your queue' })
const todayPanel = (page: Page) => page.getByRole('region', { name: 'Today on site' })

test.describe("the project manager's Home", () => {
  test('On site today adds up the workers of today and says how yesterday and the week went', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openHome(page)

    const tile = page.getByRole('link', { name: /^On site today/ })

    await expect(tile).toContainText(/\d+\s*workers/)
    await expect(tile).toContainText(/Yesterday [\d,]+ · \d+ delays? this week/)
  })

  test('Open issues counts the open issues by kind and opens the diary on Issues', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openHome(page)
    const tile = page.getByRole('link', { name: /^Open issues/ })
    await expect(tile).toContainText('1')
    await expect(tile).toContainText('1 safety')

    await tile.click()

    await expect(page).toHaveURL(/\/diary\?.*filter=issues/)
    await expect(page.getByRole('heading', { name: 'Site diary', level: 1 })).toBeVisible()
    await expect(
      page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Issues' }),
    ).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('article')).toHaveCount(2)
  })

  test('Today on site lists the two Parkview entries newest first, with the delay, and each opens its entry', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openHome(page)

    const items = todayPanel(page).getByRole('listitem')

    await expect(items).toHaveCount(2)
    await expect(items.first()).toContainText(PROJECT_NAMES.parkview)
    await expect(todayPanel(page)).toContainText('Delay: power · 2 h')
    await expect(todayPanel(page)).toContainText('Kunle Ojo · Site-wide')
    const times = (await items.locator('span.tabular-nums').allTextContents())
      .map((t) => t.trim())
      .filter((t) => /^\d{2}:\d{2}$/.test(t))
    expect(times).toEqual([...times].sort().reverse())
    await items.first().getByRole('link').click()
    await expect(page).toHaveURL(/\/diary\?.*entry=/)
    await expect(page.getByRole('dialog').getByText('Saved on the phone')).toBeVisible()
  })

  test('View site diary goes to the Site diary page', async ({ signIn }) => {
    const page = await signIn('pm')
    await openHome(page)

    await todayPanel(page).getByRole('link', { name: 'View site diary' }).click()

    await expect(page).toHaveURL(/\/diary/)
    await expect(page.getByRole('heading', { name: 'Site diary', level: 1 })).toBeVisible()
  })

  test('the queue lists the blocked parcel, the late roof slab, then the open safety issue, by date', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openHome(page)

    const rows = queue(page).getByRole('listitem')
    await expect(rows.filter({ hasText: 'Safety issue open 3 days' })).toContainText(
      'scaffold on Block B missing toe boards, Block B',
    )
    await expect(rows.filter({ hasText: 'Safety issue open 3 days' })).toContainText('Raised ')
    const titles = await rows.allInnerTexts()
    const at = (text: string) => titles.findIndex((t) => t.includes(text))
    expect(at('blocks new sales on Abuja Heights')).toBeGreaterThanOrEqual(0)
    expect(at('blocks new sales on Abuja Heights')).toBeLessThan(at('Roof slab · Block C'))
    expect(at('Roof slab · Block C')).toBeLessThan(at('Safety issue open 3 days'))
  })

  test('has no "No diary yesterday" item when yesterday was a Sunday, when sites rest', async ({
    signIn,
  }) => {
    test.skip(!YESTERDAY_IS_SUNDAY, 'Yesterday was not a Sunday')
    const page = await signIn('pm')

    await openHome(page)

    await expect(queue(page)).toContainText('Safety issue open 3 days')
    await expect(queue(page)).not.toContainText('No diary yesterday')
  })

  test('lists a missing diary for Lekki Pearl after the safety issue, from Tuesday to Sunday', async ({
    signIn,
  }) => {
    test.skip(YESTERDAY_IS_SUNDAY, 'Sites rest on Sundays: nothing is owed for them')
    const page = await signIn('pm')
    await openHome(page)

    const rows = queue(page).getByRole('listitem')
    await expect(rows.filter({ hasText: 'No diary yesterday on Lekki Pearl' })).toContainText(
      'Missing',
    )
    await expect(rows.filter({ hasText: 'No diary yesterday on Parkview' })).toHaveCount(0)
    const titles = await rows.allInnerTexts()
    const at = (text: string) => titles.findIndex((t) => t.includes(text))
    expect(at('Safety issue open 3 days')).toBeLessThan(at('No diary yesterday on Lekki Pearl'))
  })

  test('the issue item opens that issue on the project’s Issues tab, 2 clicks from Home', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await openHome(page)

    await queue(page)
      .getByRole('listitem')
      .filter({ hasText: 'Safety issue open 3 days' })
      .getByRole('link', { name: /^Open issue/ })
      .click()

    await expect(page).toHaveURL(
      new RegExp(`/projects/${projectOf(fixture, PROJECT_NAMES.victoria)}\\?.*tab=issues`),
    )
    await expect(page.getByRole('dialog').getByText(SAFETY_ISSUE)).toBeVisible()
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Resolve' })).toBeVisible()
  })

  test('the missing-diary item opens a new entry on that project', async ({ fixture, signIn }) => {
    test.skip(YESTERDAY_IS_SUNDAY, 'Sites rest on Sundays: nothing is owed for them')
    const page = await signIn('pm')
    await openHome(page)

    await queue(page)
      .getByRole('listitem')
      .filter({ hasText: 'No diary yesterday on Lekki Pearl' })
      .getByRole('link', { name: /^Add diary entry/ })
      .click()

    await expect(page).toHaveURL(
      new RegExp(`/diary/new\\?.*project=${projectOf(fixture, PROJECT_NAMES.lekki)}`),
    )
    await expect(page.getByRole('heading', { name: 'New diary entry' })).toBeVisible()
  })

  test('narrowing to Parkview Residences clears the issue, keeps today’s entries and drops the other projects’ items', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openHome(page)

    await projectFilter(page).selectOption({ label: PROJECT_NAMES.parkview })

    const issues = page.getByRole('link', { name: /^Open issues/ })
    await expect(page.getByText('No open issues')).toBeVisible()
    await expect(issues).toHaveCount(0)
    await expect(todayPanel(page).getByRole('listitem')).toHaveCount(2)
    await expect(page.getByText("You're clear for today.")).toBeVisible()
    await expect(page.getByText('Safety issue open')).toHaveCount(0)
  })

  test('a resolved issue leaves the tile and the queue', async ({ fixture, signIn }) => {
    const page = await signIn('pm')
    await page.goto(`/projects/${projectOf(fixture, PROJECT_NAMES.victoria)}?tab=issues`)
    await page.getByRole('list', { name: 'Open issues' }).getByRole('button').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Resolve' }).click()
    await expect(page.getByText('Issue resolved')).toBeVisible()

    await openHome(page)

    await expect(queue(page)).not.toContainText('Safety issue open')
    await expect(page.getByText('No open issues')).toBeVisible()
  })
})

test.describe("Halima's Home", () => {
  test('shows her project only: its open issue and no diary today, and none of the other projects', async ({
    signIn,
  }) => {
    const page = await signIn('engineer')
    await openHome(page)

    await expect(queue(page)).toContainText('Safety issue open 3 days')
    await expect(page.getByRole('link', { name: /^Open issues/ })).toContainText('1 safety')
    await expect(page.getByText('No diary yet today')).toBeVisible()
    await expect(todayPanel(page)).toContainText('No entries yet today.')
    for (const other of [PROJECT_NAMES.parkview, PROJECT_NAMES.lekki, PROJECT_NAMES.abuja]) {
      await expect(page.locator('main')).not.toContainText(other)
    }
    await expect(page.getByText(QUALITY_ISSUE)).toHaveCount(0)
  })

  test('No diary yet today offers Add diary entry, which opens the form', async ({ signIn }) => {
    const page = await signIn('engineer')
    await openHome(page)

    await page
      .getByRole('link', { name: 'Add diary entry' })
      .locator('visible=true')
      .first()
      .click()

    await expect(page).toHaveURL(/\/diary\/new/)
    await expect(page.getByRole('heading', { name: 'New diary entry' })).toBeVisible()
  })
})

test.describe('on a 375 px phone', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('Home keeps a sticky Add diary entry for the project manager and does not overflow', async ({
    signIn,
  }) => {
    const page = await signIn('pm')
    await openHome(page)

    const add = page.getByRole('link', { name: 'Add diary entry' }).locator('visible=true').last()
    await expect(add).toBeVisible()
    expect((await add.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
  })
})
