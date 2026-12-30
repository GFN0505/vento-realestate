import type { Page } from '@playwright/test'
import { checked, expect, isPhone, runFixture, test } from '../support/bills'

// Finance → Bills and the ways into it (Finance slice 8 PR 3): chips, search and filters in the
// address with Back and Forward, ⌘K, the overview's You owe, the PO's Billed and Record bill.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const rows = (page: Page, phone: boolean) =>
  phone
    ? page.getByRole('list', { name: 'Bills' }).getByRole('listitem')
    : page.getByRole('table', { name: 'Bills' }).locator('tbody tr')

const chip = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Bills' }).getByRole('button', { name, exact: true })

test('chips, search and filters live in the address and survive Back and Forward', async ({
  signIn,
  fixture,
}, info) => {
  const phone = isPhone(info)
  const page = await signIn('officer')
  const b = fixture.bills
  const vg = fixture.entities.victoria.id
  await page.goto(`/finance/bills?entity=${vg}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Bills' })).toBeVisible()
  // To pay, by due date: the overdue one first, in words.
  await expect(rows(page, phone)).toHaveCount(2)
  await expect(rows(page, phone).first()).toContainText(b.overdue.number)
  await expect(rows(page, phone).first()).toContainText('5 days overdue')
  await expect(rows(page, phone).nth(1)).toContainText(b.approved.number)
  await expect(chip(page, 'To pay')).toHaveAttribute('aria-pressed', 'true')
  await checked(page)

  await chip(page, 'Waiting for approval').click()
  await expect(page).toHaveURL(/chip=waiting/)
  await expect(rows(page, phone)).toHaveCount(2)
  // Phone cards leave out who it waits for (plan §7 Phones).
  if (!phone) await expect(rows(page, phone).first()).toContainText(/Finance|Aisha/)
  await chip(page, 'Drafts').click()
  await expect(rows(page, phone)).toHaveCount(2)
  await chip(page, 'Paid').click()
  await expect(page.getByText('No paid bills yet.', { exact: false })).toBeVisible()
  await checked(page)
  await chip(page, 'All').click()
  await expect(rows(page, phone)).toHaveCount(7)
  await expect(rows(page, phone).filter({ hasText: b.voided.number })).toContainText('Void')
  await checked(page)

  const search = page
    .getByRole('searchbox', { name: 'Search bills' })
    .or(page.getByLabel('Search bills'))
  await search.first().fill('bayo')
  await expect(page).toHaveURL(/q=bayo/)
  await expect(rows(page, phone)).toHaveCount(1)
  await search.first().fill('nothing-9')
  await expect(page.getByText('No bills match these filters.')).toBeVisible()
  await checked(page)
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(rows(page, phone)).toHaveCount(7)
  await expect(search.first()).toHaveValue('')

  await page
    .getByLabel('Project', { exact: true })
    .selectOption({ label: 'Victoria Gardens Phase 2' })
  await expect(page).toHaveURL(/project=/)
  await expect(rows(page, phone)).toHaveCount(3)

  // A bill and back: the chip and project stay; Forward returns to the bill.
  const address = page.url()
  await rows(page, phone).filter({ hasText: b.approved.number }).getByRole('link').first().click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(b.approved.number)
  await page.goBack()
  await expect(page).toHaveURL(address)
  await expect(rows(page, phone)).toHaveCount(3)
  await expect(chip(page, 'All')).toHaveAttribute('aria-pressed', 'true')
  await page.goForward()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(b.approved.number)
  await page.getByRole('main').getByRole('link', { name: 'Bills', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Bills' })).toBeVisible()

  // A deep link with a vendor shows its filter and removes it.
  await page.goto(`/finance/bills?entity=${vg}&chip=all&vendor=${fixture.vendors.bua}`)
  await expect(rows(page, phone)).toHaveCount(2)
  await page.getByRole('button', { name: /^Remove vendor filter: BUA/ }).click()
  await expect(rows(page, phone)).toHaveCount(7)
  await expect(page).not.toHaveURL(/vendor=/)
})

test('⌘K finds bills, the overview says what is owed and New bill is one click', async ({
  signIn,
  fixture,
}, info) => {
  const phone = isPhone(info)
  const page = await signIn('officer')
  await page.goto(`/finance?entity=${fixture.entities.victoria.id}`)
  const tile = page.getByRole('link', { name: 'You owe' })
  await expect(tile).toBeVisible()
  const card = page.getByRole('main')
  await expect(card).toContainText('₦2.54m')
  await expect(card).toContainText('1 bill due this week')
  await expect(card).toContainText('1 bill overdue · ₦430,000')
  await checked(page)
  await tile.click()
  await expect(page).toHaveURL(/\/finance\/bills/)
  await expect(rows(page, phone)).toHaveCount(2)
  await expect(
    page.getByRole('navigation').getByRole('link', { name: 'Bills' }).first(),
  ).toHaveAttribute('aria-current', 'page')

  const palette = async (typed: string) => {
    await page.getByRole('button', { name: /Search or run a command/ }).click()
    await page.getByRole('dialog').getByRole('combobox').fill(typed)
  }
  await palette('bill 4')
  await page
    .getByRole('option', { name: new RegExp(`${fixture.bills.waiting.number} · Lagos Roofing`) })
    .click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(fixture.bills.waiting.number)
  await palette('BAYO-77')
  await page.getByRole('option', { name: /BILL-0005 · Bayo/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('BAYO-77')
  await palette('Go to Bills to pay')
  await page.getByRole('option', { name: 'Go to Bills to pay', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Bills' })).toBeVisible()
  await palette('New bill')
  await page.getByRole('option', { name: 'New bill', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'New bill' })).toBeVisible()
})

test('the PO shows what is billed and Record bill opens New bill from it', async ({
  signIn,
  fixture,
}) => {
  const page = await signIn('officer')
  await page.goto(`/purchase-orders/${fixture.pos.received?.id}`)
  const main = page.getByRole('main')
  await expect(main).toContainText('200 of 200 bag')
  await expect(main).toContainText('₦1,960,000')
  await checked(page)

  await page.goto(`/purchase-orders/${fixture.billingPo.id}`)
  await expect(main).toContainText('No approved bills yet')
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Record bill' }).click()
  await expect(page).toHaveURL(new RegExp(`/finance/bills/new\\?.*po=${fixture.billingPo.id}`))
  await expect(page.getByText(`From ${fixture.billingPo.reference} ·`)).toBeVisible()
  await expect(page.getByLabel(/^Quantity/)).toHaveValue('2000')
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(fixture.billingPo.reference)

  // A draft PO takes no bill.
  await page.goto(`/purchase-orders/${fixture.pos.draft?.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    fixture.pos.draft?.reference ?? '',
  )
  const more = page.getByRole('button', { name: 'More actions' })
  if (await more.count()) {
    await more.click()
    await expect(page.getByRole('menuitem', { name: 'Record bill' })).toHaveCount(0)
  }
})

test('with vendor bills off there is no Bills tab, tile, command or page', async ({
  signIn,
  fixture,
}) => {
  runFixture('org-override', fixture.organizationId, 'release', 'finance.vendor_bills', 'off')
  const page = await signIn('owner')
  // The API rereads releases once a second, and a fast sign-in (a production build) can beat it:
  // load again until the page is from after the switch.
  await expect(async () => {
    await page.goto(`/finance?entity=${fixture.entities.victoria.id}`)
    await expect(
      page
        .getByRole('link', { name: 'Collected this month' })
        .or(page.getByText('Collected this month'))
        .first(),
    ).toBeVisible()
    await expect(page.getByRole('link', { name: 'Bills', exact: true })).toHaveCount(0, {
      timeout: 1000,
    })
  }).toPass({ timeout: 20_000 })
  await expect(page.getByText('You owe')).toHaveCount(0)
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  await page.getByRole('dialog').getByRole('combobox').fill('bill')
  await expect(page.getByRole('option', { name: /New bill|Bills to pay/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.goto('/finance/bills')
  await expect(
    page.getByRole('heading', { name: /not found|doesn.t exist|can.t find/i }),
  ).toBeVisible()
  await page.goto(`/finance/bills/${fixture.bills.approved.id}`)
  await expect(
    page.getByRole('heading', { name: /not found|doesn.t exist|can.t find/i }),
  ).toBeVisible()
  await page.goto(`/vendors/${fixture.vendors.bua}`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('BUA')
  await expect(page.getByRole('region', { name: 'Tax details' })).toHaveCount(0)
  await page.goto(`/purchase-orders/${fixture.billingPo.id}`)
  await expect(page.getByRole('main')).toContainText('With Finance')
  // A part-delivered PO keeps its menu (Close PO), without Record bill.
  await page.goto(`/purchase-orders/${fixture.pos.partlyReceived?.id}`)
  await page.getByRole('button', { name: 'More actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'Close PO' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Record bill' })).toHaveCount(0)
})
