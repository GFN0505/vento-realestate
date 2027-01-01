import type { Page } from '@playwright/test'
import { expectAccessible, expectNoSidewaysScroll, phone } from '../support/allocation-click'
import { menuOf } from '../support/chart'
import {
  command,
  commandOptions,
  entryRow,
  entryRows,
  expect,
  failing,
  JOURNALS,
  openEntry,
  pickPeriod,
  test,
} from '../support/ledger-views'

// Every control on Finance slice 4 PR 3's screens (plan §9): Pick a company and the books notice,
// Journals' chips, periods, orders, pages and search, the entry and its links, ⌘K, the View link
// on the opening balances, the line sheet's account picker by keyboard, and who sees what.
// 1280 and 375 px, light and dark, axe.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const isoDay = /^\d{4}-\d{2}-\d{2}$/
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
const lagosToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())

async function checked(page: Page) {
  await expectAccessible(page)
  await expectNoSidewaysScroll(page)
}

test('Pick a company, and each books notice', async ({ signIn, fixture }, testInfo) => {
  const isPhone = phone(testInfo)
  const { companies } = fixture.views
  const aisha = await signIn('finance')

  // Accounting opens on Journals on a computer; a phone lists the sections.
  await aisha.goto('/finance/accounting')
  if (isPhone) await aisha.getByRole('link', { name: /^Journals/ }).click()
  await expect(aisha).toHaveURL(/\/finance\/accounting\/journals/)
  await expect(aisha.getByRole('heading', { level: 1, name: 'Journals' })).toBeVisible()
  await expect(aisha.getByText('Pick a company to see its journals.')).toBeVisible()
  const cards = aisha.getByRole('list', { name: 'Companies' })
  await expect(cards.getByRole('listitem')).toHaveCount(4)
  await checked(aisha)

  // Not started: the notice, a way to start, and nothing to filter.
  await cards.getByRole('link', { name: new RegExp(`^${companies.parkview.name}`) }).click()
  await expect(
    aisha.getByText(`${companies.parkview.name}'s books haven't started in Vento Real Estate.`),
  ).toBeVisible()
  await expect(aisha.getByRole('searchbox')).toHaveCount(0)
  await expect(aisha.getByText(/^No entries yet/)).toHaveCount(0)
  await checked(aisha)
  await aisha.getByRole('link', { name: 'Start the books' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Books settings' })).toBeVisible()
  expect(param(aisha, 'entity')).toBe(companies.parkview.id)

  // Sent: waiting for approval, by the keyboard from the cards.
  await aisha.goto(JOURNALS)
  await cards.getByRole('link', { name: new RegExp(`^${companies.lekki.name}`) }).focus()
  await aisha.keyboard.press('Enter')
  await expect(
    aisha.getByText(
      `Opening balances for ${companies.lekki.name} are waiting for approval. Nothing posts until they're approved.`,
    ),
  ).toBeVisible()
  await expect(aisha.getByRole('searchbox')).toHaveCount(0)
  await checked(aisha)

  // A member with one company goes straight in.
  const bisi = await signIn('limitedFinance')
  await bisi.goto(JOURNALS)
  await expect(
    bisi.getByText(`${companies.victoria.name} · Numbered in the order posted`),
  ).toBeVisible()
  await expect(bisi.getByText('Pick a company to see its journals.')).toHaveCount(0)
})

test('still posting and stopped are said above the entries', async ({ signIn, fixture }) => {
  const { victoria } = fixture.views.companies
  const aisha = await signIn('finance')
  // The posting spinner never ends: without this, axe waits for it to settle for ever.
  await aisha.emulateMedia({ reducedMotion: 'reduce' })
  const catchUp = { total: 214, done: 120, through: null, finished: false }
  let stopped: null | Record<string, unknown> = null
  // The fixture's catch-up is finished: these states are written over the real answers.
  await aisha.route('**/rpc/accounting/journals/list', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { json: { books: Record<string, unknown> } }
    body.json.books.state = stopped ? 'stopped' : 'posting'
    body.json.books.catchUp = { ...catchUp, stopped }
    await route.fulfill({ response, json: body })
  })
  await aisha.route('**/rpc/accounting/books/get', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { json: Record<string, unknown> }
    body.json.catchUp = { ...catchUp, stopped }
    await route.fulfill({ response, json: body })
  })
  await aisha.goto(`${JOURNALS}?entity=${victoria.id}`)
  await expect(aisha.getByText(/^Still posting records since .* · 120 of 214\./)).toBeVisible()
  await expect(aisha.getByRole('searchbox', { name: 'Search journals' })).toBeVisible()
  await checked(aisha)

  stopped = { label: 'receipt RCT-0057', message: 'x', at: new Date().toISOString() }
  await aisha.reload()
  await expect(
    aisha.getByText(/^Posting stopped at receipt RCT-0057, so these figures are missing 94/),
  ).toBeVisible()
  await checked(aisha)
  await aisha.getByRole('link', { name: 'Open Books settings' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Books settings' })).toBeVisible()
  // A request still in flight when the page closes would throw outside the test and fail the run.
  await aisha.unrouteAll({ behavior: 'ignoreErrors' })
})

test('Journals: every chip, period, order, page and search', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { companies, total, opening, late, big, reversed, standing } = fixture.views
  const aisha = await signIn('finance')
  const base = `${JOURNALS}?entity=${companies.victoria.id}`
  await aisha.goto(base)
  const rows = entryRows(aisha, isPhone)
  await expect(rows).toHaveCount(50)
  await checked(aisha)

  // Pages: there and back, and a page past the end lands on the first.
  const pages = aisha.getByRole('navigation', { name: 'Pages', exact: true })
  await expect(pages).toContainText(`1–50 of ${total}`)
  await expect(pages.getByRole('button', { name: 'Previous' })).toBeDisabled()
  await pages.getByRole('button', { name: 'Next' }).click()
  await expect(pages).toContainText(`51–${total} of ${total}`)
  await expect(rows).toHaveCount(total - 50)
  expect(param(aisha, 'page')).toBe('2')
  await expect(pages.getByRole('button', { name: 'Next' })).toBeDisabled()
  await pages.getByRole('button', { name: 'Previous' }).click()
  await expect(rows).toHaveCount(50)
  expect(param(aisha, 'page')).toBeNull()
  await aisha.goto(`${base}&page=99`)
  await expect(rows).toHaveCount(50)
  await expect(pages).toContainText(`1–50 of ${total}`)

  // Every source chip, from page 2 the first time: filters start again at page 1.
  await pages.getByRole('button', { name: 'Next' }).click()
  const sources = aisha.getByRole('group', { name: 'Source' })
  const chip = (name: string) =>
    sources.getByRole('button', { name: new RegExp(`^${name} · \\d+$`) })
  await expect(chip('All')).toHaveText(`All · ${total}`)
  await chip('Receipts').click()
  await expect(chip('Receipts')).toHaveAttribute('aria-pressed', 'true')
  expect(param(aisha, 'source')).toBe('receipts')
  expect(param(aisha, 'page')).toBeNull()
  await expect(entryRow(aisha, isPhone, reversed.number)).toBeVisible()
  await expect(entryRow(aisha, isPhone, opening.number)).toHaveCount(0)
  for (const [name, key] of [
    ['Refunds', 'refunds'],
    ['Goods received', 'goods'],
  ] as const) {
    await chip(name).click()
    await expect(aisha.getByText('No entries match these filters.')).toBeVisible()
    expect(param(aisha, 'source')).toBe(key)
  }
  await checked(aisha)
  await chip('Opening balances').click()
  await expect(rows).toHaveCount(1)
  await expect(entryRow(aisha, isPhone, opening.number)).toBeVisible()
  await chip('All').click()
  await expect(rows).toHaveCount(50)
  expect(param(aisha, 'source')).toBeNull()

  // Orders. `late` is dated the books' first day (the 1st of this month), `big` today: on the
  // 1st they share a day and the later-posted one leads both orders, so they can't disagree.
  const order = aisha.getByRole('combobox', { name: 'Sort' })
  const newestByDate = lagosToday().endsWith('-01') ? late.number : big.number
  await expect(order).toHaveValue('date')
  await expect(rows.first()).toContainText(newestByDate)
  await order.selectOption({ label: 'Order posted' })
  await expect(rows.first()).toContainText(late.number)
  expect(param(aisha, 'sort')).toBe('posted')
  await order.selectOption({ label: 'Entry date' })
  await expect(rows.first()).toContainText(newestByDate)
  expect(param(aisha, 'sort')).toBeNull()

  // Every preset.
  const period = aisha.getByRole('button', { name: /^Period: / })
  await expect(period).toHaveAccessibleName('Period: All dates')
  for (const preset of ['This month', 'Year to date', 'Since the books started', 'Last month']) {
    await pickPeriod(aisha, preset)
    // Two presets can be the same dates (books started last month-end, in December): the
    // trigger then names the first of them.
    await expect(period).toHaveAccessibleName(
      new RegExp(`^Period: (${preset}${preset === 'Year to date' ? '|This month' : ''})$`),
    )
    expect(param(aisha, 'from')).toMatch(isoDay)
    expect(param(aisha, 'to')).toMatch(isoDay)
  }
  // Last month holds only the opening entry, dated its last day.
  await expect(rows).toHaveCount(1)
  await expect(chip('All')).toHaveText('All · 1')
  await period.click()
  await checked(aisha)
  await aisha.keyboard.press('Escape')
  await expect(period).toBeFocused()
  await pickPeriod(aisha, 'All dates')
  await expect(rows).toHaveCount(50)
  expect(param(aisha, 'from')).toBeNull()

  // Custom dates: a start after the end is said in place and changes nothing.
  await period.click()
  const picker = aisha.getByRole('dialog', { name: 'Period' })
  await picker.getByLabel('From').fill('2026-12-31')
  await picker.getByLabel('To').fill('2026-12-01')
  await picker.getByRole('button', { name: 'Apply dates' }).click()
  await expect(picker.getByText('The start of the period is after its end.')).toBeVisible()
  await expect(picker.getByLabel('From')).toHaveAttribute('aria-invalid', 'true')
  expect(param(aisha, 'from')).toBeNull()
  await checked(aisha)
  await picker.getByLabel('From').fill('2000-01-01')
  await expect(picker.getByText('The start of the period is after its end.')).toHaveCount(0)
  await picker.getByLabel('To').fill('2000-01-31')
  await picker.getByLabel('To').press('Enter')
  await expect(picker).toBeHidden()
  await expect(aisha.getByText('No entries match these filters.')).toBeVisible()
  await aisha.getByRole('button', { name: 'Clear filters' }).click()
  await expect(rows).toHaveCount(50)
  await expect(period).toHaveAccessibleName('Period: All dates')

  // Search: a JE number, a receipt, a sale, a number nobody has, and words.
  const search = aisha.getByRole('searchbox', { name: 'Search journals' })
  await search.fill(opening.number)
  await expect(rows).toHaveCount(1)
  expect(param(aisha, 'q')).toBe(opening.number)
  await search.fill(reversed.receipt.toLowerCase())
  await expect(rows).toHaveCount(2)
  await expect(entryRow(aisha, isPhone, reversed.number)).toContainText('Reversed')
  await expect(entryRow(aisha, isPhone, reversed.mirrorNumber)).toContainText('Reversal')
  await search.fill(standing.sale)
  await expect(entryRow(aisha, isPhone, standing.number)).toBeVisible()
  await search.fill('JE-9999')
  await expect(aisha.getByText('No entries match these filters.')).toBeVisible()
  await search.fill('Adaeze')
  await expect(
    aisha.getByText('Search by a JE, RCT, GRN or SUB number, like RCT-0031.'),
  ).toBeVisible()
  await checked(aisha)
  await aisha.getByRole('button', { name: 'Clear filters' }).click()
  await expect(search).toHaveValue('')
  await expect(rows).toHaveCount(50)
  expect(param(aisha, 'q')).toBeNull()

  // A hand-edited address is read, not refused.
  await aisha.goto(`${base}&source=nope&sort=up&page=-3&from=2026-12-31&to=2026-01-01&q=`)
  await expect(rows).toHaveCount(50)
  await expect(period).toHaveAccessibleName('Period: All dates')
})

test('a long search says how to search, and does not list everything', async ({
  signIn,
  fixture,
}) => {
  const aisha = await signIn('finance')
  await aisha.goto(`${JOURNALS}?entity=${fixture.views.companies.victoria.id}`)
  const search = aisha.getByRole('searchbox', { name: 'Search journals' })
  await search.fill('Adaeze Okonkwo receipt RCT-0031')
  await expect(
    aisha.getByText('Search by a JE, RCT, GRN or SUB number, like RCT-0031.'),
  ).toBeVisible()
})

test('a date that does not exist in the address is ignored', async ({ signIn, fixture }, info) => {
  const aisha = await signIn('finance')
  const base = `${JOURNALS}?entity=${fixture.views.companies.victoria.id}`
  await aisha.goto(`${base}&from=2026-02-30`)
  await expect(entryRows(aisha, phone(info))).toHaveCount(50)
})

test('a year typed too early in From is said in place, not as a failed load', async ({
  signIn,
  fixture,
}) => {
  const aisha = await signIn('finance')
  await aisha.goto(`${JOURNALS}?entity=${fixture.views.companies.victoria.id}`)
  await expect(aisha.getByRole('link', { name: /JE-\d{4}/ }).first()).toBeVisible()
  await aisha.getByRole('button', { name: /^Period: / }).click()
  const picker = aisha.getByRole('dialog', { name: 'Period' })
  await picker.getByLabel('From').fill('0202-12-01')
  const sent: string[] = []
  aisha.on('request', (r) => {
    if (r.url().includes('/rpc/accounting/journals/list')) sent.push(r.postData() ?? r.url())
  })
  await picker.getByRole('button', { name: 'Apply dates' }).click()
  // The picker says so in place, and the server is never sent a date it refuses.
  await expect(picker.getByText('Enter a date from 1900 onwards')).toBeVisible()
  await expect(picker.getByLabel('From')).toHaveAttribute('aria-invalid', 'true')
  await aisha.waitForTimeout(500)
  expect(sent.filter((body) => body.includes('0202-12-01'))).toEqual([])
  await expect(aisha.getByText(/couldn't load/)).toHaveCount(0)
})

test('a lines page past the end shows lines, not a backwards range', async ({
  signIn,
  fixture,
}) => {
  const { companies, big } = fixture.views
  const aisha = await signIn('finance')
  await aisha.goto(`${JOURNALS}/${big.id}?entity=${companies.victoria.id}&page=9`)
  await expect(aisha.getByText(/^Lines \d+–\d+ of 120$/)).toHaveText(
    /^Lines (1–100|101–120) of 120$/,
  )
})

test('Journals that fail to load can be tried again', async ({ signIn, fixture }, testInfo) => {
  const { victoria } = fixture.views.companies
  const aisha = await signIn('finance')
  const release = await failing(aisha, 'accounting/journals/list')
  await aisha.goto(`${JOURNALS}?entity=${victoria.id}`)
  await expect(aisha.getByText(/^The journals couldn't load\./)).toBeVisible()
  await checked(aisha)
  release()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  await expect(entryRows(aisha, phone(testInfo))).toHaveCount(50)
})

test('an entry: its source, reversals, lines, Back and not found', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { companies, total, reversed, opening, big, standing } = fixture.views
  const aisha = await signIn('finance')
  const base = `${JOURNALS}?entity=${companies.victoria.id}`
  await aisha.goto(base)
  const rows = entryRows(aisha, isPhone)
  const title = (number: string) =>
    aisha.getByRole('heading', { level: 1, name: new RegExp(`^${number} · `) })
  const back = aisha.getByRole('link', { name: 'Journals', exact: true }).last()

  // Back returns to the list exactly as left: order and page.
  await aisha.getByRole('combobox', { name: 'Sort' }).selectOption({ label: 'Order posted' })
  await aisha.getByRole('button', { name: 'Next' }).click()
  await expect(rows).toHaveCount(total - 50)
  const left = aisha.url()
  await openEntry(aisha, isPhone, standing.number)
  await expect(aisha.getByText('Balanced', { exact: true })).toBeVisible()
  await expect(aisha.getByText(`From receipt ${standing.receipt}`)).toBeVisible()
  await checked(aisha)
  await back.click()
  const query = (url: string) => Object.fromEntries(new URL(url).searchParams)
  await expect.poll(() => query(aisha.url())).toEqual(query(left))
  await expect(rows).toHaveCount(total - 50)

  // The source link opens the receipt, and the browser's Back returns.
  await openEntry(aisha, isPhone, standing.number)
  await aisha.getByRole('link', { name: 'Open receipt' }).click()
  await expect(aisha).toHaveURL(/\/finance\/receipts\//)
  await expect(aisha.getByText(standing.receipt).first()).toBeVisible()
  await aisha.goBack()
  await expect(title(standing.number)).toBeVisible()

  // Reversal sentences link both ways.
  await aisha.goto(`${JOURNALS}/${reversed.id}?entity=${companies.victoria.id}`)
  await expect(aisha.getByText(/^Reversed by /)).toBeVisible()
  await checked(aisha)
  await aisha.getByRole('link', { name: reversed.mirrorNumber, exact: true }).click()
  await expect(title(reversed.mirrorNumber)).toBeVisible()
  await expect(aisha.getByText(new RegExp(`^Reverses ${reversed.number} of \\d`))).toBeVisible()
  await aisha.getByRole('link', { name: reversed.number, exact: true }).click()
  await expect(title(reversed.number)).toBeVisible()
  expect(param(aisha, 'entity')).toBe(companies.victoria.id)

  // The opening entry: who approved it, and its link.
  await aisha.goto(`${JOURNALS}/${opening.id}?entity=${companies.victoria.id}`)
  await expect(aisha.getByText(/^Approved by /)).toBeVisible()
  await aisha.getByRole('link', { name: 'Open opening balances' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: /opening balances/i })).toBeVisible()
  // Its posted notice leads back to the entry.
  await aisha.getByRole('link', { name: `View entry ${opening.number}` }).click()
  await expect(title(opening.number)).toBeVisible()
  expect(param(aisha, 'entity')).toBe(companies.victoria.id)

  // And from Books settings' card.
  await aisha.goto(`/finance/accounting/books?entity=${companies.victoria.id}`)
  await aisha.getByRole('link', { name: `View entry ${opening.number}` }).click()
  await expect(title(opening.number)).toBeVisible()

  // 120 lines: two pages of them, the totals the whole entry's.
  await aisha.goto(`${JOURNALS}/${big.id}?entity=${companies.victoria.id}`)
  await expect(aisha.getByText('Lines 1–100 of 120')).toBeVisible()
  await expect(aisha.getByText('₦600.00').first()).toBeVisible()
  const linePages = aisha.getByRole('navigation', { name: 'Pages of lines' })
  await expect(linePages.getByRole('button', { name: 'Previous' })).toBeDisabled()
  await linePages.getByRole('button', { name: 'Next' }).click()
  await expect(aisha.getByText('Lines 101–120 of 120')).toBeVisible()
  expect(param(aisha, 'page')).toBe('2')
  await expect(linePages.getByRole('button', { name: 'Next' })).toBeDisabled()
  await linePages.getByRole('button', { name: 'Previous' }).click()
  await expect(aisha.getByText('Lines 1–100 of 120')).toBeVisible()
  await expectNoSidewaysScroll(aisha)

  // Phones fold each line's details.
  if (isPhone) {
    await aisha.goto(`${JOURNALS}/${standing.id}?entity=${companies.victoria.id}`)
    const details = aisha.getByRole('list', { name: 'Lines' }).getByText('Details').first()
    await details.click()
    await expect(
      aisha
        .getByRole('list', { name: 'Lines' })
        .getByText(/SUB-\d{4}|Wema/)
        .first(),
    ).toBeVisible()
    await checked(aisha)
  }

  // Not found: an id nobody has, and one that isn't an id.
  await aisha.goto(`${JOURNALS}/0190b000-0000-7000-8000-00000000ffff`)
  await expect(aisha.getByRole('heading', { name: 'Entry not found' })).toBeVisible()
  await expect(aisha.getByText("This entry isn't in this company's books.")).toBeVisible()
  await checked(aisha)
  await aisha.goto(`${JOURNALS}/not-an-entry`)
  await expect(aisha.getByRole('heading', { name: "We can't find that page" })).toBeVisible()
})

test('an entry and its lines that fail can be tried again', async ({ signIn, fixture }) => {
  const { companies, standing } = fixture.views
  const aisha = await signIn('finance')
  const address = `${JOURNALS}/${standing.id}?entity=${companies.victoria.id}`
  const entry = await failing(aisha, 'accounting/journals/get')
  await aisha.goto(address)
  await expect(aisha.getByText(/^This entry couldn't load\./)).toBeVisible()
  entry()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  await expect(aisha.getByText('Balanced', { exact: true })).toBeVisible()

  const lines = await failing(aisha, 'accounting/journals/lines')
  await aisha.goto(address)
  await expect(aisha.getByText(/^The lines couldn't load\./)).toBeVisible()
  await checked(aisha)
  lines()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  await expect(aisha.getByRole('heading', { level: 2, name: 'Lines' })).toBeVisible()
  await expect(aisha.getByText('Wema Bank').first()).toBeVisible()
})

test('⌘K goes to Journals and opens an entry by its number', async ({ signIn, fixture }) => {
  const { companies, opening } = fixture.views
  const aisha = await signIn('finance')
  await aisha.goto('/finance')
  await command(aisha, 'Go to Journals')
  await expect(aisha.getByRole('heading', { level: 1, name: 'Journals' })).toBeVisible()

  // With All companies a number means nothing: JE numbers restart per company.
  let options = await commandOptions(aisha, opening.number)
  await expect(options.filter({ hasText: `Open ${opening.number}` })).toHaveCount(0)
  await aisha.keyboard.press('Escape')

  await aisha.goto(`${JOURNALS}?entity=${companies.victoria.id}`)
  options = await commandOptions(aisha, 'je 1')
  const open = options.filter({
    hasText: `Open ${opening.number} in ${companies.victoria.name}`,
  })
  await expect(open).toBeVisible()
  await open.click()
  await expect(
    aisha.getByRole('heading', { level: 1, name: new RegExp(`^${opening.number} · `) }),
  ).toBeVisible()
  expect(param(aisha, 'entity')).toBe(companies.victoria.id)

  // By keyboard, and nothing for a number the company hasn't got.
  options = await commandOptions(aisha, 'JE-9999')
  await expect(options.filter({ hasText: 'Open JE-9999' })).toHaveCount(0)
  await aisha.getByRole('dialog').getByRole('combobox').fill('JE2')
  await expect(options.filter({ hasText: 'Open JE-0002' })).toBeVisible()
  await aisha.keyboard.press('Enter')
  await expect(aisha.getByRole('heading', { level: 1, name: /^JE-0002 · / })).toBeVisible()
})

test('the opening line’s account picker works by keyboard, wheel and at 375 px', async ({
  signIn,
  fixture,
}) => {
  const { victoria } = fixture.views.companies
  const aisha = await signIn('finance')
  await aisha.goto(`/finance/accounting/books?entity=${victoria.id}`)
  await aisha.getByRole('button', { name: 'Adjust opening balances' }).click()
  await aisha.getByRole('button', { name: 'Add line' }).first().click()
  const sheet = aisha.getByRole('dialog', { name: 'Add line' })
  const picker = sheet.getByRole('combobox', { name: 'Account' })
  await expect(picker).toHaveText('Pick an account')
  const search = aisha.getByRole('combobox', { name: 'Search accounts' })

  // A letter opens it with that letter; arrows and Enter pick; focus comes back.
  await picker.focus()
  await aisha.keyboard.press('p')
  await expect(search).toHaveValue('p')
  await expect(search).toBeFocused()
  await search.fill('12')
  const options = aisha.getByRole('option')
  const second = (await options.nth(1).textContent()) ?? ''
  await aisha.keyboard.press('ArrowDown')
  await aisha.keyboard.press('Enter')
  await expect(picker).toHaveText(second)
  await expect(picker).toBeFocused()

  // Enter opens, Esc closes the list only: the sheet stays.
  await aisha.keyboard.press('Enter')
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('')
  await aisha.keyboard.press('Escape')
  await expect(search).toBeHidden()
  await expect(picker).toBeFocused()
  await expect(sheet).toBeVisible()

  await picker.click()
  await search.fill('zzzz')
  await expect(aisha.getByText('No account matches.')).toBeVisible()
  await search.fill('')
  const list = aisha.getByRole('listbox')
  const box = await list.boundingBox()
  if (!box) throw new Error('No account list on screen')
  const width = aisha.viewportSize()?.width ?? 0
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(width)
  await checked(aisha)

  // The wheel scrolls the list, though the sheet behind it locks the page's scroll.
  await aisha.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await aisha.mouse.wheel(0, 600)
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
})

test('without the module, a source is words; without Accounting there is nothing', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { companies, standing, opening } = fixture.views
  const list = `${JOURNALS}?entity=${companies.victoria.id}`

  // Kemi: Accounting and Finance view. The fixture has no delivery or refund entry, so two
  // rows of the real answer are given those sources.
  const kemi = await signIn('auditor')
  const id = '0190b000-0000-7000-8000-000000000001'
  const targets = {
    'Goods received GRN-0001': {
      kind: 'purchase_order',
      purchaseOrderId: id,
      goodsReceiptId: id,
    },
    'Refund due · SUB-0001': { kind: 'subscription', subscriptionId: id },
  }
  const rewrite = async (page: Page) =>
    page.route('**/rpc/accounting/journals/list', async (route) => {
      const response = await route.fetch()
      const body = (await response.json()) as { json: { items: { source: object }[] } }
      Object.entries(targets).forEach(([label, target], i) => {
        const row = body.json.items[i]
        if (row) row.source = { ...row.source, label, target }
      })
      await route.fulfill({ response, json: body })
    })
  const aisha = await signIn('owner')
  await rewrite(aisha)
  await aisha.goto(list)
  for (const label of Object.keys(targets)) {
    // On phones the card is one link: the source's own link is on the entry.
    await expect(aisha.getByRole('link', { name: label, exact: true })).toHaveCount(isPhone ? 0 : 1)
  }
  await aisha.unrouteAll({ behavior: 'ignoreErrors' })
  await rewrite(kemi)
  await kemi.goto(list)
  await expect(entryRows(kemi, isPhone)).toHaveCount(50)
  for (const label of Object.keys(targets)) {
    await expect(kemi.getByText(label).filter({ visible: true }).first()).toBeVisible()
    await expect(kemi.getByRole('link', { name: label, exact: true })).toHaveCount(0)
  }
  await kemi.getByRole('searchbox', { name: 'Search journals' }).fill(standing.receipt)
  // The list is dimmed while the search loads; axe on the dimmed list fails contrast.
  await expect(kemi).toHaveURL(new RegExp(`q=${standing.receipt}`))
  await expect(kemi.locator('[aria-busy="true"]')).toHaveCount(0)
  await checked(kemi)
  await kemi.unrouteAll({ behavior: 'ignoreErrors' })
  await kemi.goto(`${list}&q=${standing.receipt}`)
  await openEntry(kemi, isPhone, standing.number)
  await expect(kemi.getByRole('link', { name: 'Open receipt' })).toBeVisible()
  await kemi.goto(`${JOURNALS}/${opening.id}?entity=${companies.victoria.id}`)
  await expect(kemi.getByRole('link', { name: 'Open opening balances' })).toBeVisible()
  await kemi.goto(`${JOURNALS}?entity=${companies.parkview.id}`)
  await expect(kemi.getByText('Ask your accountant to start them in Books settings.')).toBeVisible()
  await expect(kemi.getByRole('link', { name: 'Start the books' })).toHaveCount(0)
  await checked(kemi)

  // A Viewer and a member limited to a project: no tab, no page, no ⌘K.
  for (const role of ['viewer', 'projectFinance'] as const) {
    const page = await signIn(role)
    await page.goto('/finance')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Accounting', exact: true })).toHaveCount(0)
    const options = await commandOptions(page, 'Journals')
    await expect(options.filter({ hasText: 'Go to Journals' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.goto(list)
    await expect(page.getByRole('heading', { name: /don't have access|can't find/i })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'Journals' })).toHaveCount(0)
    await page.goto(`${JOURNALS}/${standing.id}`)
    await expect(page.getByText('Balanced', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /don't have access|can't find/i })).toBeVisible()
  }
})

test('dark theme: the list and an entry', async ({ signIn, fixture }, testInfo) => {
  const { companies, reversed } = fixture.views
  const aisha = await signIn('finance')
  await aisha.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
  for (const address of [JOURNALS, `${JOURNALS}/${reversed.id}`]) {
    await aisha.goto(`${address}?entity=${companies.victoria.id}`)
    await expect(aisha.locator('html')).toHaveClass(/dark/)
    await expect(aisha.getByText(/JE-\d{4}/).first()).toBeVisible()
    await checked(aisha)
    await testInfo.attach('dark', {
      body: await aisha.screenshot({ fullPage: !phone(testInfo) }),
      contentType: 'image/png',
    })
  }
})

// --- PR 4: the trial balance, the account ledger, exports, bank balances and Cash -------------

const TRIAL_BALANCE = '/finance/accounting/trial-balance'
const LEDGER = '/finance/accounting/ledger'

/** The ledger's lines: table rows on a computer, cards on a phone. */
const ledgerLines = (page: Page) =>
  page
    .getByRole('table', { name: /^Lines on / })
    .locator('tbody tr')
    .or(page.getByRole('list', { name: /^Lines on / }).locator(':scope > li'))
    .filter({ has: page.getByRole('link', { name: /^JE-\d{4}$/ }) })

/** Picks an account in the ledger's picker by typing its code. */
async function pickAccount(page: Page, code: string) {
  await page.getByRole('combobox', { name: 'Account' }).click()
  await page.getByRole('combobox', { name: 'Search accounts' }).fill(code)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('combobox', { name: 'Account' })).toContainText(code)
}

test('Trial balance: every control, the rows, the notes and Export', async ({
  signIn,
  fixture,
}) => {
  const { companies } = fixture.views
  const aisha = await signIn('finance')
  await aisha.goto(TRIAL_BALANCE)
  await expect(aisha.getByText('Pick a company to see its trial balance.')).toBeVisible()
  await aisha
    .getByRole('list', { name: 'Companies' })
    .getByRole('link', { name: new RegExp(`^${companies.victoria.name}`) })
    .click()
  await expect(aisha.getByText('Debits equal credits')).toBeVisible()
  await expect(aisha.getByText(/^Opening at .*, the books' first day$/)).toBeVisible()
  await expect(aisha.getByText(/isn't locked yet\. Figures can still change\.$/)).toBeVisible()
  await expect(aisha.getByText('Opening balance equity should be nil')).toBeVisible()
  await checked(aisha)

  // This month, then back to Year to date.
  await aisha.getByRole('button', { name: 'This month' }).click()
  await expect.poll(() => param(aisha, 'period')).toBe('month')
  await expect(aisha.getByRole('button', { name: 'This month' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await aisha.getByRole('button', { name: 'Year to date' }).click()
  await expect.poll(() => param(aisha, 'period')).toBeNull()

  // Accounts with no balance join the list, and leave it again.
  const accounts = aisha.getByRole('link', { name: /^\d{4}(-\d{2})? / })
  const withBalance = await accounts.count()
  await aisha.getByRole('switch', { name: 'Show accounts with no balance' }).click()
  await expect.poll(() => param(aisha, 'show')).toBe('all')
  await expect.poll(() => accounts.count()).toBeGreaterThan(withBalance)
  await aisha.getByRole('switch', { name: 'Show accounts with no balance' }).click()
  await expect.poll(() => accounts.count()).toBe(withBalance)

  // As at the books' start: the opening entry is the movement, the opening at the year's start.
  const start = fixture.views.opening
  expect(start.number).toMatch(/^JE-/)
  const asAt = aisha.getByLabel('As at')
  await asAt.fill('2020-01-31')
  await expect.poll(() => param(aisha, 'asAt')).toBe('2020-01-31')
  await expect(aisha.getByText(/^Opening at 1 Jan 2020$/)).toBeVisible()
  await expect(aisha.getByText('No account has a balance as at this day.')).toBeVisible()
  // A year typed too early is said in place and never asked for.
  await asAt.fill('0202-12-01')
  await expect(aisha.getByText('Enter a date from 1900 onwards')).toBeVisible()
  await expect.poll(() => param(aisha, 'asAt')).toBe('2020-01-31')
  await aisha.goto(`${TRIAL_BALANCE}?entity=${companies.victoria.id}`)

  // Export CSV downloads the file.
  const download = aisha.waitForEvent('download')
  await aisha.getByRole('button', { name: 'Export CSV' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.csv$/)
  await expect(aisha.getByText('Trial balance exported')).toBeVisible()

  // A row opens its ledger for the same days.
  await aisha.getByRole('link', { name: '3200 Opening balance equity' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Account ledger' })).toBeVisible()
  expect(param(aisha, 'from')).toMatch(isoDay)
  expect(param(aisha, 'to')).toMatch(isoDay)
  await expect(ledgerLines(aisha).first()).toBeVisible()
})

test('Trial balance and the ledger that fail can be tried again', async ({ signIn, fixture }) => {
  const { companies } = fixture.views
  const aisha = await signIn('finance')
  const tb = await failing(aisha, 'accounting/trialBalance/get')
  await aisha.goto(`${TRIAL_BALANCE}?entity=${companies.victoria.id}`)
  await expect(aisha.getByText(/^The trial balance couldn't load\./)).toBeVisible()
  await checked(aisha)
  tb()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  await expect(aisha.getByText('Debits equal credits')).toBeVisible()

  const lines = await failing(aisha, 'accounting/ledger/accountLines')
  await aisha.goto(`${LEDGER}?entity=${companies.victoria.id}`)
  await pickAccount(aisha, '1240')
  await expect(aisha.getByText(/^This ledger couldn't load\./)).toBeVisible()
  lines()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  await expect(ledgerLines(aisha).first()).toBeVisible()
})

test('Account ledger: the picker, presets, pages, Latest, links and Export', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { companies, opening } = fixture.views
  const aisha = await signIn('finance')
  await aisha.goto(`${LEDGER}?entity=${companies.victoria.id}`)
  await expect(aisha.getByText('Pick an account to see its lines.')).toBeVisible()
  await expect(aisha.getByRole('combobox', { name: 'Account' })).toBeFocused()
  await checked(aisha)

  // By keyboard: ↓ opens the picker, typing finds the account, Enter picks it.
  await aisha.keyboard.press('ArrowDown')
  await aisha.getByRole('combobox', { name: 'Search accounts' }).fill('prepay')
  await aisha.keyboard.press('Enter')
  await expect(aisha.getByRole('combobox', { name: 'Account' })).toContainText('1240 Prepayments')
  await expect(aisha.getByRole('region', { name: 'Period figures' })).toBeVisible()
  await checked(aisha)

  // Pages: Next, Previous, Latest.
  const pages = aisha.getByRole('navigation', { name: 'Pages' })
  await pages.getByRole('button', { name: 'Next' }).click()
  await expect.poll(() => param(aisha, 'page')).toBe('2')
  await expect(aisha.getByText(/^Balance brought forward ₦/)).toBeVisible()
  await pages.getByRole('button', { name: 'Previous' }).click()
  await expect.poll(() => param(aisha, 'page')).toBeNull()
  await pages.getByRole('button', { name: 'Latest' }).click()
  await expect(pages.getByRole('button', { name: 'Latest' })).toBeDisabled()
  await expect(pages.getByRole('button', { name: 'Next' })).toBeDisabled()

  // Presets: Since the books started starts with the opening entry.
  await pickPeriod(aisha, 'Since the books started')
  await expect.poll(() => param(aisha, 'page')).toBeNull()
  await expect(ledgerLines(aisha).first()).toContainText(opening.number)
  await pickPeriod(aisha, 'Last month')
  await expect(ledgerLines(aisha)).toHaveCount(1)
  await pickPeriod(aisha, 'This month')
  await expect(ledgerLines(aisha).first()).toBeVisible()

  // Export CSV, then the refusal over 50,000 lines in plain words.
  const download = aisha.waitForEvent('download')
  await aisha.getByRole('button', { name: 'Export CSV' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.csv$/)
  await expect(aisha.getByText('Account ledger exported')).toBeVisible()
  await aisha.route('**/rpc/accounting/ledger/export', (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        json: {
          defined: false,
          code: 'BAD_REQUEST',
          status: 400,
          message: 'Narrow the dates to export. This period has 64,210 lines.',
          data: { reason: 'too_many_lines' },
        },
      }),
    }),
  )
  await aisha.getByRole('button', { name: 'Export CSV' }).click()
  await expect(
    aisha.getByText('Narrow the dates to export. This period has 64,210 lines.'),
  ).toBeVisible()
  await expect(
    aisha.getByText('One export holds up to 50,000 lines. Pick a shorter period.'),
  ).toBeVisible()

  // An entry from a line; its lines' account opens the ledger again.
  await ledgerLines(aisha)
    .first()
    .getByRole('link', { name: /^JE-\d{4}$/ })
    .click()
  await expect(aisha.getByRole('heading', { level: 1, name: /^JE-\d{4} · / })).toBeVisible()
  const lineList = isPhone ? aisha.getByRole('list', { name: 'Lines' }) : aisha.getByRole('table')
  await lineList
    .getByRole('link', { name: /^1240 Prepayments/ })
    .first()
    .click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Account ledger' })).toBeVisible()
  await expect(aisha.getByRole('combobox', { name: 'Account' })).toContainText('1240 Prepayments')
  await expectNoSidewaysScroll(aisha)
})

test('View ledger from the Chart and Bank accounts, and ⌘K', async ({ signIn, fixture }) => {
  const { companies } = fixture.views
  const aisha = await signIn('finance')
  await aisha.goto(`/finance/accounting/chart?entity=${companies.victoria.id}`)
  await (await menuOf(aisha, '1240 Prepayments'))
    .getByRole('menuitem', { name: 'View ledger' })
    .click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Account ledger' })).toBeVisible()
  await expect(aisha.getByRole('combobox', { name: 'Account' })).toContainText('1240 Prepayments')
  expect(param(aisha, 'entity')).toBe(companies.victoria.id)

  await aisha.goto('/finance/bank-accounts')
  const victoria = aisha.getByRole('region', { name: companies.victoria.name })
  await victoria
    .getByRole('button', { name: /^Actions for / })
    .first()
    .click()
  await aisha.getByRole('menuitem', { name: 'View ledger' }).click()
  await expect(aisha.getByRole('combobox', { name: 'Account' })).toContainText(/^1\d{3}-\d{2} /)
  await expect.poll(() => param(aisha, 'bank')).toBeNull()
  expect(param(aisha, 'account')).toMatch(/^[0-9a-f-]{36}$/)

  await command(aisha, 'Go to Trial balance')
  await expect(aisha.getByRole('heading', { level: 1, name: 'Trial balance' })).toBeVisible()
  await command(aisha, 'Go to Account ledger')
  await expect(aisha.getByRole('heading', { level: 1, name: 'Account ledger' })).toBeVisible()
})

test('Cash on the overview and Home, and balances on Bank accounts', async ({
  signIn,
  fixture,
}) => {
  const { companies } = fixture.views
  const aisha = await signIn('finance')
  await aisha.goto('/finance')
  const cash = aisha.getByRole('group', { name: 'Cash' })
  await expect(cash.getByText(/^\d+ accounts?$/)).toBeVisible()
  // Parkview, Lekki Pearl (waiting for approval) and the fixture's third company.
  await expect(cash.getByText('3 companies’ books haven’t started')).toBeVisible()
  await checked(aisha)
  await cash.getByRole('link', { name: 'Cash' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Bank accounts' })).toBeVisible()
  await expect(
    aisha
      .getByRole('region', { name: companies.victoria.name })
      .getByText(/^₦[\d,]+\.\d{2} in \d+ accounts?$/),
  ).toBeVisible()
  // Accounting edit links the not-started company to Books settings.
  await aisha
    .getByRole('region', { name: companies.parkview.name })
    .getByRole('link', { name: 'Balances show once the books start' })
    .click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Books settings' })).toBeVisible()

  // Home: Cash, all companies opens Bank accounts; a project hides it and says why.
  await aisha.goto('/')
  const tile = aisha.getByRole('link', { name: /Cash, all companies/ })
  await expect(tile).toContainText(/\d+ accounts?/)
  await tile.click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Bank accounts' })).toBeVisible()
  const project = fixture.projects?.['Victoria Gardens Phase 2']
  if (project) {
    await aisha.goto(`/?project=${project}`)
    await expect(aisha.getByText('Cash is per company.')).toBeVisible()
    await expect(aisha.getByRole('link', { name: 'Show all projects' })).toBeVisible()
  }
})
