import type { Page } from '@playwright/test'
import { expectAccessible, expectNoSidewaysScroll, phone } from '../support/allocation-click'
import {
  expect,
  lagosToday,
  owedAnswer,
  owedRowOf,
  test,
  tileOf,
} from '../support/finance-overview'
import { atLagos, sheetOf } from '../support/overdue'
import { projectFilter } from '../support/projects'
import { failCall } from '../support/sales-click'

// Click-through of J-FIN-12's slice-1 screens (Finance slice 1 plan §8, owner's rule: every
// control): the tabs, both tiles and By company, the header's Record receipt, Try again with the
// read failing once; on Buyers who owe every chip, the search and Clear filters, the sort, the
// project filter, Previous and Next, Send reminder and the sheet's Cancel, the back link; the
// Receipts date chip; ⌘K's Go to Finance and Go to Buyers who owe; Home's Overdue tile.
// 1280 and 375 px.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

async function command(page: Page, name: string) {
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  const palette = page.getByRole('dialog', { name: 'Search or run a command' })
  await palette.getByRole('combobox').fill(name)
  // The label exactly: "Go to Finance" mustn't also pick a longer "Go to Finance …".
  await palette
    .getByRole('option')
    .filter({ hasText: new RegExp(`^${name}(?![ a-z])`) })
    .click()
}

test('the overview: tabs, tiles, By company, Record receipt, Try again and ⌘K', async ({
  signIn,
}, testInfo) => {
  const aisha = await signIn('finance')
  // Reads retry twice on a weak network; the error shows once they all fail.
  const fail = await failCall(aisha, 'finance/overview')
  await aisha.goto('/finance')
  await expect(aisha.getByRole('alert')).toContainText('Couldn’t load the overview.')
  await fail.release()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  const collected = tileOf(aisha, 'Collected this month')
  await expect(collected).toContainText('receipts · last month')

  // By company opens and folds on either width.
  const byCompany = collected.getByRole('button', { name: 'By company' })
  const open = phone(testInfo) ? 'false' : 'true'
  await expect(byCompany).toHaveAttribute('aria-expanded', open)
  await byCompany.click()
  await expect(byCompany).toHaveAttribute('aria-expanded', open === 'true' ? 'false' : 'true')
  await tileOf(aisha, 'Owed to you').getByRole('button', { name: 'By company' }).click()

  // The tabs, each keeping the company.
  const tabs = aisha.getByRole('navigation', { name: 'Finance' })
  await tabs.getByRole('link', { name: 'Receipts' }).click()
  await expect(aisha).toHaveURL(/\/finance\/receipts$/)
  await tabs.getByRole('link', { name: 'Bank accounts' }).click()
  await expect(aisha).toHaveURL(/\/finance\/bank-accounts$/)
  await tabs.getByRole('link', { name: 'Overview' }).click()
  await expect(aisha).toHaveURL(/\/finance$/)

  // The header's Record receipt opens the sheet over Receipts.
  await aisha.getByRole('main').getByRole('link', { name: 'Record receipt' }).click()
  await expect(aisha.getByRole('dialog', { name: 'Record receipt' })).toBeVisible()
  await aisha.goBack()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()

  // Collected's link, then the Receipts date chip removes itself.
  await collected.getByRole('link', { name: 'Collected this month' }).click()
  await expect(aisha).toHaveURL(new RegExp(`to=${lagosToday()}`))
  await aisha.getByRole('button', { name: /^Remove dates: received/ }).click()
  await expect(aisha).not.toHaveURL(/from=/)
  await expectNoSidewaysScroll(aisha)

  // ⌘K: Go to Finance (the overview) and Go to Buyers who owe.
  await command(aisha, 'Go to Finance')
  await expect(aisha).toHaveURL(/\/finance$/)
  await command(aisha, 'Go to Buyers who owe')
  await expect(aisha.getByRole('heading', { level: 1, name: 'Buyers who owe' })).toBeVisible()
})

test('Buyers who owe: chips, search, Clear filters, sort, project, pages, Send reminder, back', async ({
  signIn,
}, testInfo) => {
  const aisha = await signIn('finance')
  await atLagos(aisha, '10:00')
  const fail = await failCall(aisha, 'finance/owed/list')
  await aisha.goto('/finance/buyers-who-owe')
  await expect(aisha.getByRole('alert')).toContainText('Buyers who owe couldn’t load.')
  await fail.release()
  await aisha.getByRole('button', { name: 'Try again' }).click()
  const tunde = owedRowOf(aisha, 'Tunde Bakare', phone(testInfo))
  await expect(tunde).toBeVisible()

  // Every chip, then All.
  for (const [chip, show] of [
    ['Overdue · 1', 'overdue'],
    ['Due this week · 1', 'due_soon'],
  ] as const) {
    const answer = owedAnswer(aisha)
    await aisha.getByRole('button', { name: chip }).click()
    await answer
    await expect(aisha).toHaveURL(new RegExp(`show=${show}`))
  }
  await aisha.getByRole('button', { name: 'All · 2' }).click()
  await expect(aisha).not.toHaveURL(/show=/)

  // The sort, both ways.
  await aisha.getByRole('combobox', { name: 'Sort' }).selectOption('amount')
  await expect(aisha).toHaveURL(/sort=amount/)
  await aisha.getByRole('combobox', { name: 'Sort' }).selectOption('oldest')
  await expect(aisha).not.toHaveURL(/sort=/)

  // A search that finds nobody, then Clear filters.
  await aisha.getByRole('searchbox', { name: 'Search buyer, unit or SUB' }).fill('zzzz')
  await expect(aisha.getByText('No buyers match these filters')).toBeVisible()
  await expectAccessible(aisha)
  await aisha.getByRole('button', { name: 'Clear filters' }).click()
  await expect(tunde).toBeVisible()
  await aisha.getByRole('searchbox', { name: 'Search buyer, unit or SUB' }).fill('C-09')
  await expect(owedRowOf(aisha, 'Adaeze Okonkwo', phone(testInfo))).toHaveCount(0)
  await aisha.getByRole('searchbox', { name: 'Search buyer, unit or SUB' }).fill('')
  await expect(owedRowOf(aisha, 'Adaeze Okonkwo', phone(testInfo))).toBeVisible()

  // Send reminder, then Cancel: nothing sent, the sheet leaves the address.
  await tunde.getByRole('button', { name: 'Send reminder to Tunde Bakare' }).click()
  const sheet = sheetOf(aisha, 'Send reminder')
  await expect(sheet.getByRole('article', { name: 'Reminder to Tunde Bakare' })).toBeVisible()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  await expect(aisha).not.toHaveURL(/sheet=/)

  // Previous and Next, over pages the server says hold 30 buyers (page 2 repeats page 1's rows,
  // so the page doesn't fall back to page 1 for being past the end).
  let first: { json: { total: number } } | null = null
  await aisha.route('**/rpc/finance/owed/list', async (route) => {
    if (!first) {
      first = (await (await route.fetch()).json()) as { json: { total: number } }
      first.json.total = 30
    }
    await route.fulfill({ json: first })
  })
  await aisha.reload()
  const pages = aisha.getByRole('navigation', { name: 'Pages' })
  await expect(pages.getByText('1–25 of 30')).toBeVisible()
  await pages.getByRole('button', { name: 'Next' }).click()
  await expect(aisha).toHaveURL(/page=2/)
  await pages.getByRole('button', { name: 'Previous' }).click()
  await expect(aisha).not.toHaveURL(/page=/)
  await aisha.unroute('**/rpc/finance/owed/list')

  // The buyer's name opens the sale; the back link returns to the overview.
  await aisha.getByRole('link', { name: 'Tunde Bakare' }).first().click()
  await expect(aisha.getByRole('heading', { level: 1 })).toContainText('SUB-')
  await aisha.goBack()
  await aisha.getByRole('main').getByRole('link', { name: 'Finance', exact: true }).click()
  await expect(aisha).toHaveURL(/\/finance$/)
})

test('the project filter narrows Buyers who owe and says where', async ({ signIn }, testInfo) => {
  // The filter shows to members who can view Projects: the MD, not the Finance role.
  const md = await signIn('owner')
  await md.goto('/finance/buyers-who-owe')
  await expect(owedRowOf(md, 'Adaeze Okonkwo', phone(testInfo))).toBeVisible()
  await projectFilter(md).selectOption({ label: 'Lekki Pearl' })
  await expect(md.getByText(/overdue · 1 buyer late in Lekki Pearl/)).toBeVisible()
  await expect(owedRowOf(md, 'Adaeze Okonkwo', phone(testInfo))).toHaveCount(0)
  await projectFilter(md).selectOption({ label: 'All projects' })
  await expect(owedRowOf(md, 'Adaeze Okonkwo', phone(testInfo))).toBeVisible()
})

test('Home’s Overdue tile opens Buyers who owe on Overdue for Finance', async ({ signIn }) => {
  const aisha = await signIn('finance')
  await aisha.goto('/')
  const tile = aisha.getByRole('link', { name: /Overdue/ }).filter({ hasText: '₦12.6m' })
  await tile.click()
  await expect(aisha).toHaveURL(/\/finance\/buyers-who-owe\?.*show=overdue/)
  await expect(aisha.getByRole('button', { name: 'Overdue · 1' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})
