import type { Page } from '@playwright/test'
import { expectNoSidewaysScroll, phone } from '../support/allocation-click'
import { expect, owedRowOf, test, tileOf } from '../support/finance-overview'
import { holdCall } from '../support/sales-click'

// J-FIN-12 roles and states beyond the click-through: someone with no Finance access is denied
// (and ⌘K never offers the pages), the MD sees everything with Record receipt, a member limited
// to one company can't reach another company's figures by editing the address, and the pages
// show their loading state before the figures arrive. 1280 and 375 px.

test.setTimeout(180_000)
test.use({ actionTimeout: 15_000 })

async function commandOptions(page: Page, query: string) {
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  const palette = page.getByRole('dialog', { name: 'Search or run a command' })
  await palette.getByRole('combobox').fill(query)
  return palette.getByRole('option')
}

test('someone with no Finance access is denied both pages and ⌘K never offers them', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  for (const path of ['/finance', '/finance/buyers-who-owe']) {
    await grace.goto(path)
    await expect(
      grace.getByRole('heading', { name: "You don't have access to Finance" }),
    ).toBeVisible()
    await expect(grace.getByText('Tunde Bakare')).toHaveCount(0)
    await expect(grace.getByRole('group', { name: 'Owed to you' })).toHaveCount(0)
  }
  await grace.goto('/')
  const options = await commandOptions(grace, 'Buyers who owe')
  await expect(options.filter({ hasText: 'Go to Buyers who owe' })).toHaveCount(0)
  await expect(options.filter({ hasText: 'Record receipt' })).toHaveCount(0)
})

test('the MD sees both tiles, Record receipt and every company', async ({ signIn }, testInfo) => {
  const md = await signIn('owner')
  await md.goto('/finance')
  await expect(tileOf(md, 'Collected this month')).toContainText('receipts · last month')
  await expect(tileOf(md, 'Owed to you')).toContainText('1 buyer late')
  await expect(md.getByRole('main').getByRole('link', { name: 'Record receipt' })).toBeVisible()
  await expectNoSidewaysScroll(md)
  await md.goto('/finance/buyers-who-owe')
  await expect(owedRowOf(md, 'Tunde Bakare', phone(testInfo))).toBeVisible()
  await expect(owedRowOf(md, 'Adaeze Okonkwo', phone(testInfo))).toBeVisible()
  await expect(md.getByRole('button', { name: 'Send reminder to Tunde Bakare' })).toBeEnabled()
})

test('a Viewer is offered Go to Buyers who owe but never Record receipt', async ({ signIn }) => {
  const viewer = await signIn('viewer')
  await viewer.goto('/finance')
  const options = await commandOptions(viewer, 'Go to Buyers who owe')
  await expect(options.filter({ hasText: 'Go to Buyers who owe' })).toHaveCount(1)
  await expect(options.filter({ hasText: /^Record receipt/ })).toHaveCount(0)
})

test('a member limited to one company cannot read another by editing the address', async ({
  signIn,
  fixture,
}, testInfo) => {
  const bisi = await signIn('limitedFinance')
  await bisi.goto(`/finance/buyers-who-owe?entity=${fixture.entities.lekki.id}`)
  // Whatever the page does with a company she can't see, Tunde's (Lekki Pearl) never shows.
  await expect(
    bisi.getByRole('heading', { level: 1, name: /Buyers who owe|Finance/ }),
  ).toBeVisible()
  await expect(bisi.getByText('Tunde Bakare')).toHaveCount(0)
  await expect(bisi.getByText('Lekki Pearl Estates Ltd')).toHaveCount(0)
  await bisi.goto(`/finance?entity=${fixture.entities.lekki.id}`)
  await expect(bisi.getByRole('heading', { level: 1, name: /Finance/ })).toBeVisible()
  await expect(bisi.getByText('Lekki Pearl Estates Ltd')).toHaveCount(0)
  await expect(owedRowOf(bisi, 'Tunde Bakare', phone(testInfo))).toHaveCount(0)
})

test('the overview shows its heading, then the tiles once the read answers', async ({ signIn }) => {
  const aisha = await signIn('finance')
  const hold = await holdCall(aisha, 'finance/overview')
  await aisha.goto('/finance')
  await expect(aisha.getByRole('group', { name: 'Collected this month' })).toHaveCount(0)
  await hold.release()
  await expect(tileOf(aisha, 'Collected this month')).toContainText('receipts · last month')
})

test('Buyers who owe shows no rows until the read answers', async ({ signIn }, testInfo) => {
  const aisha = await signIn('finance')
  const hold = await holdCall(aisha, 'finance/owed/list')
  await aisha.goto('/finance/buyers-who-owe')
  await expect(owedRowOf(aisha, 'Tunde Bakare', phone(testInfo))).toHaveCount(0)
  await expect(aisha.getByRole('alert')).toHaveCount(0)
  await hold.release()
  await expect(owedRowOf(aisha, 'Tunde Bakare', phone(testInfo))).toBeVisible()
})

test('a Receipts date range from the address shows its chip, and a bad one is ignored', async ({
  signIn,
}) => {
  const aisha = await signIn('finance')
  await aisha.goto('/finance/receipts?from=2026-12-01&to=2026-12-31')
  await expect(aisha.getByRole('button', { name: /^Remove dates: received/ })).toBeVisible()
  await aisha.goto('/finance/receipts?from=not-a-date&to=2026-13-45')
  await expect(aisha.getByRole('heading', { level: 1, name: 'Receipts' })).toBeVisible()
  await expect(aisha.getByRole('button', { name: /^Remove dates/ })).toHaveCount(0)
})
