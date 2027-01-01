import { readFile } from 'node:fs/promises'
import type { Download, Page } from '@playwright/test'
import { expectAccessible, expectNoSidewaysScroll, phone } from '../support/allocation-click'
import {
  command,
  commandOptions,
  expect,
  type LedgerViewsFixture,
  pickPeriod,
  test,
} from '../support/ledger-views'
import { sql } from '../support/sql'

// Finance slice 4 PR 4, what `ledger-views-click.spec.ts` doesn't click: every period preset and
// custom days, running balances across three pages, switching accounts (archived and switched
// off too), the CSVs against the screen, the two-step prompt, rows against their ledgers, Cash's
// states, every kind of member, ⌘K with Ask on, and dark mode.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

const TB = '/finance/accounting/trial-balance'
const LEDGER = '/finance/accounting/ledger'

const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)

async function checked(page: Page) {
  await expectAccessible(page)
  await expectNoSidewaysScroll(page)
}

const ledgerLines = (page: Page) =>
  page
    .getByRole('table', { name: /^Lines on / })
    .locator('tbody tr')
    .or(page.getByRole('list', { name: /^Lines on / }).locator(':scope > li'))
    .filter({ has: page.getByRole('link', { name: /^JE-\d{4}$/ }) })

const figures = (page: Page) => page.getByRole('region', { name: 'Period figures' })

/** A figure under the period's strip, by its label: "₦150,000,000.00 Dr". */
const figure = (page: Page, label: RegExp) =>
  figures(page).locator('dt').filter({ hasText: label }).locator('xpath=following-sibling::dd[1]')

const MONEY = /₦([\d,]+\.\d{2})( (Dr|Cr))?/g

/** Every naira figure in a text, in kobo, debit positive. */
function kobo(text: string): number[] {
  return [...text.matchAll(MONEY)].map((m) => {
    const value = Math.round(Number((m[1] ?? '0').replaceAll(',', '')) * 100)
    return m[3] === 'Cr' ? -value : value
  })
}

/** The page is settled: no read in flight over the lines. */
const settled = (page: Page) => expect(page.locator('main [aria-busy="true"]')).toHaveCount(0)

async function accountId(fixture: LedgerViewsFixture, code: string): Promise<string> {
  const [row] = sql<{ id: string }>(
    'select id from ledger_accounts where organization_id = $1 and code = $2',
    [(fixture as unknown as { organizationId: string }).organizationId, code],
  )
  if (!row) throw new Error(`No account ${code}`)
  return row.id
}

async function pickAccount(page: Page, text: string) {
  await page.getByRole('combobox', { name: 'Account' }).click()
  await page.getByRole('combobox', { name: 'Search accounts' }).fill(text)
  await page.keyboard.press('Enter')
}

const lagosToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())

const dayBefore = (day: string) => {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

test('every period preset and custom days, each asked of the address', async ({
  signIn,
  fixture,
}) => {
  const { companies, opening } = fixture.views
  const aisha = await signIn('finance')
  const id = await accountId(fixture, '1240')
  await aisha.goto(`${LEDGER}?entity=${companies.victoria.id}&account=${id}`)
  await expect(ledgerLines(aisha).first()).toBeVisible()

  const today = lagosToday()
  const monthStart = `${today.slice(0, 7)}-01`
  const lastMonthEnd = dayBefore(monthStart)
  const presets = [
    ['Last month', `${lastMonthEnd.slice(0, 7)}-01`, lastMonthEnd],
    ['This month', monthStart, today],
    // The books started at last month's end, so the year to date begins the day after.
    ['Year to date', monthStart, today],
    ['Since the books started', lastMonthEnd, today],
  ] as const
  for (const [label, from, to] of presets) {
    await pickPeriod(aisha, label)
    await expect.poll(() => [param(aisha, 'from'), param(aisha, 'to')]).toEqual([from, to])
    await expect(aisha.getByRole('button', { name: `Period: ${label}` })).toBeVisible()
  }

  // Custom days: the start itself holds the opening entry alone.
  const trigger = aisha.getByRole('button', { name: /^Period: / })
  const dialog = aisha.getByRole('dialog', { name: 'Period' })
  await trigger.click()
  await dialog.getByLabel('From').fill(lastMonthEnd)
  await dialog.getByLabel('To').fill(lastMonthEnd)
  await dialog.getByRole('button', { name: 'Apply dates' }).click()
  await expect.poll(() => param(aisha, 'to')).toBe(lastMonthEnd)
  await expect(ledgerLines(aisha)).toHaveCount(1)
  await expect(ledgerLines(aisha).first()).toContainText(opening.number)

  // The wrong way round is said in place and nothing changes.
  await trigger.click()
  // The day before today, not the 1st: on the 1st that would be the same day, not earlier.
  await dialog.getByLabel('From').fill(today)
  await dialog.getByLabel('To').fill(dayBefore(today))
  await dialog.getByRole('button', { name: 'Apply dates' }).click()
  await expect(dialog.getByLabel('From')).toHaveAttribute('aria-invalid', 'true')
  expect(param(aisha, 'from')).toBe(lastMonthEnd)
  await aisha.keyboard.press('Escape')

  // A period with no lines keeps its opening and closing, and offers no export.
  await aisha.goto(
    `${LEDGER}?entity=${companies.victoria.id}&account=${id}&from=2020-01-01&to=2020-01-31`,
  )
  await expect(
    aisha.getByText('No entries on 1240 Prepayments in January 2020.', { exact: true }),
  ).toBeVisible()
  await expect(figures(aisha)).toContainText('Closing at 31 Jan 2020')
  await expect(aisha.getByRole('button', { name: 'Export CSV' })).toHaveCount(0)
  await checked(aisha)
})

test('the running balance adds up line by line and carries over every page', async ({
  signIn,
  fixture,
}) => {
  const { companies } = fixture.views
  const aisha = await signIn('finance')
  const id = await accountId(fixture, '1240')
  await aisha.goto(`${LEDGER}?entity=${companies.victoria.id}&account=${id}`)
  await pickPeriod(aisha, 'Since the books started')
  await expect(ledgerLines(aisha)).toHaveCount(50)
  await settled(aisha)

  const pager = aisha.getByRole('navigation', { name: 'Pages' })
  let previous = kobo((await figure(aisha, /^Opening at/).textContent()) ?? '')[0] ?? Number.NaN
  for (let page = 1; ; page++) {
    if (page > 1) {
      // Polled: until the page's own read lands, the one before it is still on screen.
      const forward = aisha.getByText(/^Balance brought forward /)
      await expect.poll(async () => kobo((await forward.textContent()) ?? '')[0]).toBe(previous)
      await settled(aisha)
    }
    for (const text of await ledgerLines(aisha).allInnerTexts()) {
      // The line's own amount, then the balance after it.
      const [amount, balance] = kobo(text).slice(-2) as [number, number]
      // In a two-column table the amount has no Dr/Cr: the side is the step's sign.
      expect(Math.abs(balance - previous)).toBe(Math.abs(amount))
      previous = balance
    }
    if (await pager.getByRole('button', { name: 'Next' }).isDisabled()) break
    await pager.getByRole('button', { name: 'Next' }).click()
    await expect.poll(() => param(aisha, 'page')).toBe(String(page + 1))
  }
  expect(kobo((await figure(aisha, /^Closing at/).textContent()) ?? '')[0]).toBe(previous)
  expect(Number(param(aisha, 'page'))).toBeGreaterThanOrEqual(3)
})

test('switching accounts, archived and switched-off ones keeping their history', async ({
  signIn,
  fixture,
}) => {
  const { companies } = fixture.views
  const aisha = await signIn('finance')
  const prepayments = await accountId(fixture, '1240')
  const equity = await accountId(fixture, '3200')
  const base = `${LEDGER}?entity=${companies.victoria.id}`
  await aisha.goto(`${base}&account=${prepayments}&page=2`)
  await expect(aisha.getByText(/^Balance brought forward/)).toBeVisible()

  // A new account starts at page 1; Back returns to the old one's page.
  await pickAccount(aisha, '3200')
  await expect.poll(() => param(aisha, 'account')).toBe(equity)
  await expect.poll(() => param(aisha, 'page')).toBeNull()
  await expect(ledgerLines(aisha).first()).toBeVisible()
  await aisha.goBack()
  await expect.poll(() => param(aisha, 'page')).toBe('2')
  await expect(aisha.getByRole('combobox', { name: 'Account' })).toContainText('1240 Prepayments')

  // Nothing found is said in the picker.
  await aisha.getByRole('combobox', { name: 'Account' }).click()
  await aisha.getByRole('combobox', { name: 'Search accounts' }).fill('zzzz')
  await expect(aisha.getByText('No account has that code or name.')).toBeVisible()
  await aisha.keyboard.press('Escape')

  // States the screens can't reach for an account with history, so written straight to the rows.
  const user = fixture.members.finance.email
  sql(
    `update ledger_accounts set archived_at = now(),
       archived_by_user_id = (select id from users where email = $2) where id = $1`,
    [prepayments, user],
  )
  sql(
    `update ledger_account_companies set switched_off_at = now(),
       switched_off_by_user_id = (select id from users where email = $3)
     where account_id = $1 and entity_id = $2`,
    [equity, companies.victoria.id, user],
  )
  await aisha.goto(`${base}&account=${equity}`)
  await expect(figures(aisha).getByText('Off in this company')).toBeVisible()
  await expect(ledgerLines(aisha).first()).toBeVisible()
  await aisha.getByRole('combobox', { name: 'Account' }).click()
  const search = aisha.getByRole('combobox', { name: 'Search accounts' })
  await search.fill('1240')
  await expect(aisha.getByRole('option', { name: /1240 Prepayments.*Archived/ })).toBeVisible()
  await search.fill('3200')
  await expect(aisha.getByRole('option', { name: /3200 .*Off/ })).toBeVisible()
  await search.fill('1240')
  await aisha.keyboard.press('Enter')
  await expect.poll(() => param(aisha, 'account')).toBe(prepayments)
  await expect(ledgerLines(aisha).first()).toBeVisible()
  await checked(aisha)

  // An account that isn't there says so.
  await aisha.goto(`${base}&account=01900000-0000-7000-8000-000000000000`)
  await expect(aisha.getByText("This account isn't in this company's books.")).toBeVisible()
})

async function csv(download: Download) {
  const text = await readFile(await download.path(), 'utf8')
  expect(text.charCodeAt(0)).toBe(0xfeff)
  const rows = text
    .slice(1)
    .trimEnd()
    .split('\r\n')
    .map((r) => r.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.replace(/^"|"$/g, '')))
  const head = (name: string) => rows.find((r) => r[0] === name)?.[1]
  return { rows, head }
}

async function exported(page: Page) {
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export CSV' }).click()
  const file = await download
  return { name: file.suggestedFilename(), ...(await csv(file)) }
}

const csvKobo = (v: string | undefined) => Math.round(Number(v) * 100)

test('the CSVs say what the screen says', async ({ signIn, fixture }) => {
  const { companies } = fixture.views
  const aisha = await signIn('finance')
  const id = await accountId(fixture, '1240')
  const today = lagosToday()
  const from = `${today.slice(0, 7)}-01`
  await aisha.goto(
    `${LEDGER}?entity=${companies.victoria.id}&account=${id}&from=${from}&to=${today}`,
  )
  await expect(ledgerLines(aisha)).toHaveCount(50)

  const ledger = await exported(aisha)
  expect(ledger.name).toBe(`account-ledger-1240-${from}-to-${today}.csv`)
  expect(ledger.head('Company')).toBe(companies.victoria.name)
  expect(ledger.head('Account')).toBe('1240 Prepayments')
  expect([ledger.head('From'), ledger.head('To')]).toEqual([from, today])
  const opening = kobo((await figure(aisha, /^Opening at/).textContent()) ?? '')[0]
  const closing = kobo((await figure(aisha, /^Closing at/).textContent()) ?? '')[0]
  expect(csvKobo(ledger.head('Opening balance'))).toBe(opening)
  expect(csvKobo(ledger.head('Closing balance'))).toBe(closing)

  const header = ledger.rows.findIndex((r) => r[0] === 'Date')
  const lines = ledger.rows.slice(header + 1)
  const col = (name: string) => ledger.rows[header]?.indexOf(name) ?? -1
  // Every line of the period, not the page: the same entries and balances, in the same order.
  await expect(aisha.getByRole('navigation', { name: 'Pages' })).toContainText(`of ${lines.length}`)
  const shown = await ledgerLines(aisha).allInnerTexts()
  shown.forEach((text, i) => {
    expect(text).toContain(lines[i]?.[col('Entry')])
    expect(kobo(text).at(-1)).toBe(csvKobo(lines[i]?.[col('Balance')]))
  })

  await aisha.goto(`${TB}?entity=${companies.victoria.id}&period=month`)
  await expect(aisha.getByText('Debits equal credits')).toBeVisible()
  const tb = await exported(aisha)
  expect(tb.name).toBe(`trial-balance-${today}.csv`)
  expect(tb.head('Company')).toBe(companies.victoria.name)
  expect([tb.head('As at'), tb.head('From')]).toEqual([today, from])
  const start = tb.rows.findIndex((r) => r[0] === 'Code')
  const accounts = tb.rows.slice(start + 1, -1)
  await expect(aisha.getByRole('link', { name: /^\d{4}(-\d{2})? / })).toHaveCount(accounts.length)
  const total = tb.rows.at(-1) ?? []
  expect(total[0]).toBe('Total')
  // The foot: debit balances over credit balances (two lines).
  const foot = await aisha
    .getByRole('status')
    .filter({ hasText: /^Closing debit balances/ })
    .textContent()
  expect(kobo(foot ?? '')).toEqual([csvKobo(total[7]), csvKobo(total[8])])
  expect(total[7]).toBe(total[8])
  for (const row of accounts) {
    await expect(aisha.getByRole('link', { name: `${row[0]} ${row[1]}` })).toBeVisible()
  }
})

test('every trial balance row opens its ledger for the same days, at the same closing', async ({
  signIn,
  fixture,
}, testInfo) => {
  const { companies } = fixture.views
  const aisha = await signIn('finance')
  await aisha.goto(`${TB}?entity=${companies.victoria.id}&period=month`)
  await expect(aisha.getByText('Debits equal credits')).toBeVisible()
  await checked(aisha)
  const today = lagosToday()

  const rows = phone(testInfo)
    ? aisha.locator('main li').filter({ has: aisha.getByRole('link') })
    : aisha.getByRole('row').filter({ has: aisha.getByRole('link') })
  const seen: { href: string; closing: number }[] = []
  for (const row of await rows.all()) {
    const href = await row.getByRole('link').getAttribute('href')
    // biome-ignore lint/performance/useDomNodeTextContent: rendered text keeps the figures apart; textContent runs them together.
    const money = kobo(await row.innerText())
    // A card shows its closing first; a table row ends with it.
    const closing = phone(testInfo) ? money[0] : money.at(-1)
    seen.push({ href: href ?? '', closing: closing ?? Number.NaN })
  }
  expect(seen.length).toBeGreaterThan(1)

  // The foot's totals are the rows' own.
  const foot = kobo(
    (await aisha
      .getByRole('status')
      .filter({ hasText: /^Closing debit balances/ })
      .textContent()) ?? '',
  )
  const debit = seen.reduce((sum, r) => sum + Math.max(r.closing, 0), 0)
  const credit = seen.reduce((sum, r) => sum - Math.min(r.closing, 0), 0)
  expect(foot).toEqual([debit, credit])
  expect(debit).toBe(credit)

  for (const { href, closing } of seen) {
    const search = new URL(href, aisha.url()).searchParams
    expect([search.get('from'), search.get('to')]).toEqual([`${today.slice(0, 7)}-01`, today])
    await aisha.goto(href)
    await expect
      .poll(async () => kobo((await figure(aisha, /^Closing at/).textContent()) ?? '')[0])
      .toBe(closing)
  }
})

test('Export with two-step off asks for it, and no file is made', async ({ signIn, fixture }) => {
  const { companies } = fixture.views
  const aisha = await signIn('finance')
  await aisha.goto(`${TB}?entity=${companies.victoria.id}`)
  await expect(aisha.getByText('Debits equal credits')).toBeVisible()
  sql('update users set two_factor_enabled = false where email = $1', [
    fixture.members.finance.email,
  ])
  let downloads = 0
  aisha.on('download', () => downloads++)
  await aisha.getByRole('button', { name: 'Export CSV' }).click()
  await expect(
    aisha.getByRole('heading', { name: 'Set up two-step sign-in' }).first(),
  ).toBeVisible()
  expect(downloads).toBe(0)
  await expect(aisha.getByText('Trial balance exported')).toHaveCount(0)
})

test('Cash while posting, when stopped, and for a company that has not started', async ({
  signIn,
  fixture,
}) => {
  const { companies } = fixture.views
  const aisha = await signIn('finance')
  let state: 'posting' | 'stopped' = 'posting'
  // The fixture's catch-up is finished: these states are written over the real answer.
  await aisha.route('**/rpc/finance/overview**', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { json: { cash?: { unfinished: unknown[] } } }
    if (body.json.cash) {
      body.json.cash.unfinished = [
        {
          entityId: companies.victoria.id,
          name: companies.victoria.name,
          state,
          done: 120,
          total: 214,
        },
      ]
    }
    await route.fulfill({ response, json: body })
  })
  await aisha.goto('/finance')
  const cash = aisha.getByRole('group', { name: 'Cash' })
  await expect(cash.getByText(`Still posting for ${companies.victoria.name}`)).toBeVisible()
  await checked(aisha)
  state = 'stopped'
  await aisha.reload()
  await expect(
    cash.getByText(`Posting stopped for ${companies.victoria.name}, so Cash is missing records`),
  ).toBeVisible()
  await checked(aisha)

  // No company in view has started: the tile is left out, not shown as ₦0.
  await aisha.unroute('**/rpc/finance/overview**')
  await aisha.goto(`/finance?entity=${companies.parkview.id}`)
  await expect(aisha.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(aisha.locator('main [aria-busy="true"]')).toHaveCount(0)
  await expect(aisha.getByRole('group').first()).toBeVisible()
  await expect(cash).toHaveCount(0)
  await aisha.goto(`/?entity=${companies.parkview.id}`)
  await expect(aisha.getByText('Shows once the books start')).toBeVisible()
  await expect(aisha.getByRole('link', { name: /Cash, all companies/ })).toHaveCount(0)

  const project = fixture.projects?.['Victoria Gardens Phase 2']
  expect(project).toBeTruthy()
  await aisha.goto(`/?project=${project}`)
  await expect(aisha.getByText('Cash is per company.')).toBeVisible()
  await expect(aisha.getByRole('link', { name: /Cash, all companies/ })).toHaveCount(0)
  await checked(aisha)
  // **Show all projects** clears the project, and Cash is back.
  await aisha.getByRole('link', { name: 'Show all projects' }).click()
  await expect(aisha).not.toHaveURL(/project=/)
  await expect(aisha.getByRole('link', { name: /Cash, all companies/ })).toBeVisible()
})

async function noAccounting(page: Page, fixture: LedgerViewsFixture) {
  const { companies } = fixture.views
  for (const query of ['Trial balance', 'Account ledger']) {
    const options = await commandOptions(page, query)
    await expect(options.filter({ hasText: `Go to ${query}` })).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
  for (const address of [TB, LEDGER]) {
    await page.goto(`${address}?entity=${companies.victoria.id}`)
    await expect(page.getByRole('heading', { name: /don't have access|can't find/i })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0)
  }
}

test('a Viewer and a member limited to a project open neither report', async ({
  signIn,
  fixture,
}) => {
  const viewer = await signIn('viewer')
  await viewer.goto('/finance')
  await expect(viewer.getByRole('heading', { level: 1 })).toBeVisible()
  await noAccounting(viewer, fixture)

  const limited = await signIn('projectFinance')
  await limited.goto('/finance')
  await expect(limited.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(limited.getByRole('group').first()).toBeVisible()
  await expect(limited.getByRole('group', { name: 'Cash' })).toHaveCount(0)
  await limited.goto('/finance/bank-accounts')
  await expect(limited.getByRole('heading', { level: 1, name: 'Bank accounts' })).toBeVisible()
  await expect(limited.getByRole('region', { name: /Ltd$/ }).first()).toBeVisible()
  await expect(limited.getByText(/in \d+ accounts?$/)).toHaveCount(0)
  await expect(limited.getByText('Balances show once the books start')).toHaveCount(0)
  await noAccounting(limited, fixture)
})

test('a member without Finance view sees no Cash, balances or reports', async ({
  signIn,
  fixture,
}) => {
  const legal = await signIn('landLegal')
  await legal.goto('/finance/bank-accounts')
  await expect(legal.getByRole('heading', { name: /don't have access|can't find/i })).toBeVisible()
  await legal.goto('/finance')
  await expect(legal.getByRole('group', { name: 'Cash' })).toHaveCount(0)
  await legal.goto('/')
  await expect(legal.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(legal.getByText('Cash, all companies')).toHaveCount(0)
  await noAccounting(legal, fixture)
})

test('Accounting view alone reads both reports but cannot export', async ({ signIn, fixture }) => {
  const { companies } = fixture.views
  const kemi = await signIn('auditor')
  await kemi.goto(`${TB}?entity=${companies.victoria.id}`)
  await expect(kemi.getByText('Debits equal credits')).toBeVisible()
  await expect(kemi.getByRole('button', { name: 'Export CSV' })).toHaveCount(0)
  await kemi.getByRole('link', { name: '1240 Prepayments' }).click()
  await expect(ledgerLines(kemi).first()).toBeVisible()
  await expect(kemi.getByRole('button', { name: 'Export CSV' })).toHaveCount(0)
  await kemi.goto('/finance/bank-accounts')
  await kemi
    .getByRole('region', { name: companies.victoria.name })
    .getByRole('button', { name: /^Actions for / })
    .first()
    .click()
  // Statements (slice 14) is Finance view: an auditor reads a bank account's statements too.
  await expect(kemi.getByRole('menuitem')).toHaveText(['Statements', 'View ledger'])

  // A member of one company can't reach another's books by address.
  const bisi = await signIn('limitedFinance')
  await bisi.goto(`${TB}?entity=${companies.parkview.id}`)
  await expect(bisi.getByText(/^The trial balance couldn't load\./)).toBeVisible()
  await expect(bisi.getByRole('table')).toHaveCount(0)
})

test('⌘K keeps the company, and with Ask on, Enter still opens a JE number', async ({
  signIn,
  fixture,
}) => {
  const { companies } = fixture.views
  const aisha = await signIn('finance')
  await aisha.goto(`/finance?entity=${companies.victoria.id}`)
  for (const name of ['Trial balance', 'Account ledger']) {
    await command(aisha, `Go to ${name}`)
    await expect(aisha.getByRole('heading', { level: 1, name })).toBeVisible()
    expect(param(aisha, 'entity')).toBe(companies.victoria.id)
  }
  // The best match takes the highlight across groups, and the input points at it.
  const ledger = await commandOptions(aisha, 'ledger')
  const best = ledger.filter({ hasText: 'Go to Account ledger' })
  await expect(best).toHaveAttribute('aria-selected', 'true')
  const palette = aisha.getByRole('dialog', { name: 'Search or run a command' })
  const activeId = await palette.getByRole('combobox').getAttribute('aria-activedescendant')
  expect(activeId).toBe(await best.getAttribute('id'))
  await aisha.keyboard.press('Escape')
  const options = await commandOptions(aisha, 'JE-0002')
  // Ask is offered for the same words, so Enter must not fall to it.
  await expect(options.filter({ hasText: /Ask “JE-0002”/ })).toHaveCount(1)
  await expect(options.filter({ hasText: 'Open JE-0002' })).toBeVisible()
  await expect(options.filter({ hasText: 'Open JE-0002' })).toHaveAttribute('aria-selected', 'true')
  await aisha.keyboard.press('Enter')
  await expect(aisha.getByRole('heading', { level: 1, name: /^JE-0002 · / })).toBeVisible()
})

test('dark: the ledger, the trial balance, balances and Cash', async ({
  signIn,
  fixture,
}, testInfo) => {
  const { companies } = fixture.views
  const aisha = await signIn('finance')
  const id = await accountId(fixture, '1240')
  await aisha.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
  const screens = [
    [`${LEDGER}?entity=${companies.victoria.id}&account=${id}&page=2`, /^Balance brought forward/],
    [`${LEDGER}?entity=${companies.victoria.id}`, /^Pick an account/],
    [`${TB}?entity=${companies.victoria.id}&show=all`, /^Debits equal credits$/],
    [TB, /^Pick a company/],
    ['/finance/bank-accounts', /in \d+ accounts?$/],
    ['/finance', /^\d+ accounts?$/],
    ['/', /\d+ accounts?/],
  ] as const
  for (const [address, ready] of screens) {
    await aisha.goto(address)
    await expect(aisha.locator('html')).toHaveClass(/dark/)
    await expect(aisha.getByText(ready).first()).toBeVisible()
    await settled(aisha)
    await checked(aisha)
    await testInfo.attach('dark', { body: await aisha.screenshot(), contentType: 'image/png' })
  }
})
