import type { Page } from '@playwright/test'
import { api, expect, type ProcurementFixture, test, VICTORIA } from '../support/procurement'
import { projectFilter } from '../support/projects'
import { test as vendorsTest } from '../support/vendors'

// The organization-wide Purchase orders page (owner, 7 Dec 2026): the sidebar entry, the list
// across projects, the tab's chips, search, the top bar's project filter, opening a PO, the empty
// and filtered-empty states, a project-limited manager, viewers, and phones. The procurement
// fixture's seven POs are all on Victoria Gardens Phase 2; specs add one on Parkview Residences
// through the API. Deliver-by dates count from the fixture's `today`, never the clock.

test.setTimeout(120_000)

const PARKVIEW = 'Parkview Residences'
const heading = (page: Page) => page.getByRole('heading', { name: 'Purchase orders', level: 1 })

/** A PO's link: its number in the table, or the card that starts with it on phones. */
const poLink = (page: Page, reference: string) =>
  page.getByRole('link', { name: new RegExp(`^${reference}(?!\\d)`) })

/**
 * "Due today" is worked out in the browser: pin its clock to the fixture's day (noon in Lagos),
 * so a run that crosses Lagos midnight can't flip the result.
 */
const pinToday = (page: Page, fixture: ProcurementFixture) =>
  page.clock.setFixedTime(new Date(`${fixture.today}T12:00:00+01:00`))

async function openList(page: Page, search = '') {
  await page.goto(`/purchase-orders${search}`)
  await expect(heading(page)).toBeVisible()
}

/** Kunle raises a typed-line PO on Parkview Residences (no BoQ line needed), as the API allows. */
async function parkviewPo(page: Page, fixture: ProcurementFixture): Promise<string> {
  const projectId = fixture.projects[PARKVIEW] ?? ''
  const vendors = await api<{ items: { id: string }[] }>(page, 'projects/vendors/options', {
    search: 'BUA',
    materialIds: [],
    page: 1,
    pageSize: 6,
  })
  const project = await api<{ phases: { id: string }[] }>(page, 'projects/get', { id: projectId })
  const po = await api<{ reference: string }>(page, 'projects/po/create', {
    projectId,
    vendorId: vendors.items[0]?.id,
    deliverBy: fixture.today,
    lines: [
      {
        phaseId: project.phases[0]?.id,
        description: 'Granite chippings',
        unit: 'tonne',
        quantity: '30',
        rate: '42000',
      },
    ],
  })
  return po.reference
}

test('the sidebar opens every PO across projects, newest first, with what each needs', async ({
  fixture,
  signIn,
  isMobile,
}) => {
  test.skip(Boolean(isMobile), 'The sidebar is desktop only (phones: the 375 px test)')
  const page = await signIn('pm')
  await pinToday(page, fixture)
  await page.goto('/')
  const nav = page.getByRole('navigation', { name: 'Main' })
  const entry = nav.getByRole('link', { name: /^Purchase orders/ })
  await expect(entry).toBeVisible()
  // The sidebar's names may carry an "early access" tag: compare by where each label starts.
  const items = await nav
    .getByRole('link')
    .evaluateAll((links) => links.map((a) => (a.textContent ?? '').trim()))
  const at = (label: string) => items.findIndex((t) => t.startsWith(label))
  expect(at('Purchase orders')).toBe(at('Vendors') + 1)
  await entry.click()
  await expect(heading(page)).toBeVisible()
  await expect(page).toHaveURL(/\/purchase-orders(\?|$)/)
  await expect(page.getByText('7 purchase orders')).toBeVisible()

  const rows = page.getByRole('table', { name: 'Purchase orders' }).getByRole('row')
  // The header, then the newest (the received PO) first.
  await expect(rows.nth(1)).toContainText(fixture.pos.received.reference)
  const partly = rows.filter({ hasText: fixture.pos.partlyReceived.reference })
  await expect(partly).toContainText(VICTORIA)
  await expect(partly).toContainText('BUA Distributors Ltd')
  await expect(partly).toContainText('150 of 400 bags')
  await expect(partly).toContainText('Partly received')
  await expect(partly).toContainText('Due today')
  const waiting = rows.filter({ hasText: fixture.pos.waiting.reference })
  await expect(waiting).toContainText('₦21,070,000')
  await expect(waiting).toContainText('Waiting for approval')
  await expect(page.getByRole('link', { name: 'New purchase order' })).toBeVisible()
})

test('chips and search live in the address; nothing matching offers Clear filters', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await openList(page)
  await page.getByRole('button', { name: 'Waiting', exact: true }).click()
  await expect(page).toHaveURL(/status=waiting/)
  await expect(poLink(page, fixture.pos.waiting.reference)).toBeVisible()
  await expect(poLink(page, fixture.pos.received.reference)).toHaveCount(0)

  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(poLink(page, fixture.pos.approved.reference)).toBeVisible()
  await expect(poLink(page, fixture.pos.partlyReceived.reference)).toBeVisible()
  await expect(poLink(page, fixture.pos.waiting.reference)).toHaveCount(0)

  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByLabel('Search by PO number or vendor').fill(fixture.pos.approved.reference)
  await expect(page).toHaveURL(/q=PO-/)
  await expect(poLink(page, fixture.pos.approved.reference)).toBeVisible()
  await expect(poLink(page, fixture.pos.received.reference)).toHaveCount(0)
  // A shared link opens the same view.
  await page.reload()
  await expect(page.getByLabel('Search by PO number or vendor')).toHaveValue(
    fixture.pos.approved.reference,
  )
  await expect(poLink(page, fixture.pos.received.reference)).toHaveCount(0)

  await page.getByLabel('Search by PO number or vendor').fill('no such vendor')
  await expect(page.getByText('No purchase orders match these filters.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(poLink(page, fixture.pos.received.reference)).toBeVisible()
  await expect(page.getByLabel('Search by PO number or vendor')).toHaveValue('')
})

test('the top bar’s project narrows the list, and a row opens the PO', async ({
  fixture,
  signIn,
  isMobile,
}) => {
  const page = await signIn('pm')
  await page.goto('/')
  const parkview = await parkviewPo(page, fixture)
  await openList(page)
  await expect(poLink(page, parkview)).toBeVisible()

  await projectFilter(page).selectOption({ label: VICTORIA })
  await expect(page).toHaveURL(new RegExp(`project=${fixture.projects[VICTORIA]}`))
  await expect(poLink(page, parkview)).toHaveCount(0)
  await expect(poLink(page, fixture.pos.waiting.reference)).toBeVisible()
  if (!isMobile)
    await expect(page.getByRole('columnheader', { name: 'PO · Project' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Closed', exact: true }).click()
  await expect(page.getByText('No purchase orders match these filters.')).toBeVisible()
  await page.getByRole('button', { name: 'Waiting', exact: true }).click()

  await poLink(page, fixture.pos.waiting.reference).click()
  await expect(
    page.getByRole('heading', { name: fixture.pos.waiting.reference, level: 1 }),
  ).toBeVisible()
  // Opened from the list, the back link returns to it as it was left.
  await page.getByRole('link', { name: 'Purchase orders', exact: true }).last().click()
  await expect(heading(page)).toBeVisible()
  await expect(page).toHaveURL(/status=waiting/)
  await expect(page).toHaveURL(new RegExp(`project=${fixture.projects[VICTORIA]}`))
  await expect(page.getByRole('button', { name: 'Waiting', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  // From the project's Purchases tab, it stays "Purchases · Victoria Gardens Phase 2".
  await page.goto(`/purchase-orders/${fixture.pos.waiting.id}`)
  await expect(page.getByRole('link', { name: `Purchases · ${VICTORIA}` })).toBeVisible()
})

test('a project manager limited to Victoria Gardens sees only its POs, even asking for another', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await kunle.goto('/')
  const parkview = await parkviewPo(kunle, fixture)

  const halima = await signIn('engineer')
  await openList(halima)
  await expect(poLink(halima, fixture.pos.waiting.reference)).toBeVisible()
  await expect(halima.getByText('7 purchase orders')).toBeVisible()
  await expect(poLink(halima, parkview)).toHaveCount(0)
  await openList(halima, `?project=${fixture.projects[PARKVIEW]}`)
  await expect(poLink(halima, parkview)).toHaveCount(0)

  // Her one project is the PO's: New purchase order doesn't ask which.
  await openList(halima)
  await halima.getByRole('link', { name: 'New purchase order' }).locator('visible=true').click()
  await expect(halima.getByRole('heading', { name: 'New purchase order', level: 1 })).toBeVisible()
  await expect(halima.getByText('Vendor', { exact: true }).first()).toBeVisible()
  await expect(halima.getByLabel('Which project is it for?')).toHaveCount(0)
  await halima.getByRole('link', { name: 'Purchase orders', exact: true }).last().click()
  await expect(heading(halima)).toBeVisible()
})

test('viewers and Finance read the list without New purchase order', async ({
  fixture,
  signIn,
}) => {
  for (const role of ['viewer', 'finance'] as const) {
    const page = await signIn(role)
    await openList(page)
    await expect(poLink(page, fixture.pos.received.reference)).toBeVisible()
    await expect(page.getByRole('link', { name: 'New purchase order' })).toHaveCount(0)
  }
})

vendorsTest(
  'with no purchase orders yet, the page says what one is and offers New purchase order',
  async ({ signIn }) => {
    const page = await signIn('pm')
    await openList(page)
    await expect(page.getByText(/^No purchase orders yet\. A purchase order/)).toBeVisible()
    // The empty state's button is the page's one primary (phones: the sticky bar's).
    const add = page.getByRole('link', { name: 'New purchase order' }).locator('visible=true')
    await expect(add).toHaveCount(1)
    await add.click()
    await expect(page).toHaveURL(/\/purchase-orders\/new/)
    await expect(page.getByRole('heading', { name: 'New purchase order', level: 1 })).toBeVisible()
  },
)

test('signed out, the list and Receive goods go to sign-in, not the 404', async ({ page }) => {
  await page.goto('/purchase-orders')
  await expect(page).toHaveURL(/\/sign-in\?redirect=/)
  await page.goto('/goods/new')
  await expect(page).toHaveURL(/\/sign-in\?redirect=/)
})

test.describe('at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('Purchase orders is in More, as cards that open the PO, with no sideways scroll', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    await pinToday(page, fixture)
    await page.goto('/')
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('link', { name: 'Purchase orders' }).click()
    await expect(heading(page)).toBeVisible()
    await expect(poLink(page, fixture.pos.draft.reference)).toContainText('Deliver by')
    const card = poLink(page, fixture.pos.partlyReceived.reference)
    await expect(card).toContainText('Due today')
    await expect(card).toContainText('150 of 400 bags')
    await expect(page.getByRole('link', { name: 'New purchase order' })).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await card.click()
    await expect(
      page.getByRole('heading', { name: fixture.pos.partlyReceived.reference, level: 1 }),
    ).toBeVisible()
  })
})
