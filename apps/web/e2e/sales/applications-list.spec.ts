import type { Page } from '@playwright/test'
import { releaseFlags, setReleaseOverride } from '../support/fixtures'
import { notAskRow } from '../support/not-ask-row'
import { api, expect, type SalesFixture, test, visible } from '../support/sales'

// Sales → Buyers → Applications (Sales slice 4 PR 4): the chips, search and pages live in the
// address, 50 to a page. Without `sales.applications` none of it exists: Buyers has no tab or
// Send button, and the pages are a 404.

test.setTimeout(180_000)

const VG = 'Victoria Gardens Phase 2'
const NOT_FOUND = "We can't find that page"

/** `count` links on Victoria Gardens, named "Prospect 01"…, sent by the signed-in person. */
async function sendMany(page: Page, fixture: SalesFixture, from: number, count: number) {
  const projectId = fixture.projects[VG]
  for (let i = from; i < from + count; i++) {
    await api(page, 'sales/applications/send', {
      projectId,
      prospect: { name: `Prospect ${String(i).padStart(2, '0')}` },
    })
  }
}

test('chips, search and pages are in the address, and Back walks through them', async ({
  fixture,
  signIn,
}) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  // 52 links: more than a page. Sending is limited per person a minute, so two people send.
  const owner = await signIn('owner')
  await owner.goto('/sales/buyers')
  await sendMany(owner, fixture, 1, 26)
  const grace = await signIn('sales')
  await grace.goto('/sales/buyers')
  await sendMany(grace, fixture, 27, 25)
  await api(grace, 'sales/applications/send', {
    projectId: fixture.projects[VG],
    prospect: { name: 'Zainab Bello' },
  })

  await grace.goto('/sales/applications')
  await expect(grace.getByText(/^52 applications/)).toBeVisible()
  const pages = grace.getByRole('navigation', { name: 'Pages' })
  await expect(pages.getByText('1–50 of 52')).toBeVisible()

  // Page 2, then Back.
  await pages.getByRole('button', { name: 'Next' }).click()
  await expect(grace).toHaveURL(/page=2/)
  await expect(pages.getByText('51–52 of 52')).toBeVisible()
  await grace.goBack()
  await expect(pages.getByText('1–50 of 52')).toBeVisible()

  // Search by name: one row, the page starts again.
  await grace.getByRole('searchbox', { name: 'Search names or APP numbers' }).fill('Zainab')
  await expect(grace).toHaveURL(/q=Zainab/)
  await expect(grace.getByText('Zainab Bello')).toBeVisible()
  await expect(grace.getByText('Prospect 01')).toHaveCount(0)
  await expect(pages).toHaveCount(0)

  // Chips: Sent keeps it; To review has none, and Clear filters brings everything back.
  const chips = grace.getByRole('group', { name: 'Status' })
  await chips.getByRole('button', { name: 'Sent' }).click()
  await expect(grace).toHaveURL(/chip=sent/)
  await expect(grace.getByText('Zainab Bello')).toBeVisible()
  await chips.getByRole('button', { name: 'To review' }).click()
  await expect(grace.getByText('No applications match these filters.')).toBeVisible()
  await grace.getByRole('button', { name: 'Clear filters' }).click()
  await expect(grace).not.toHaveURL(/chip=|q=/)
  await expect(pages.getByText('1–50 of 52')).toBeVisible()
})

test('a new organization sees the empty state with one action', async ({ fixture, signIn }) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  await grace.goto('/sales/applications')
  await expect(
    grace.getByText(
      'No applications yet. Send a form and buyers fill in their own details and KYC.',
    ),
  ).toBeVisible()
  await expect(grace.getByRole('link', { name: 'Buyers', exact: true }).last()).toBeVisible()
  await visible(grace, 'Send application form').click()
  await expect(grace.getByRole('dialog', { name: 'Send application form' })).toBeVisible()
})

test('without sales.applications there is no tab, no Send button and the pages are a 404', async ({
  fixture,
  signIn,
}) => {
  // The e2e organizations are internal, where the flag starts: this one has it turned off.
  setReleaseOverride(fixture.organizationId, 'sales.applications', 'off')
  const grace = await signIn('sales')
  await grace.goto('/sales/buyers')
  await expect(grace.getByRole('heading', { name: 'Buyers', level: 1 })).toBeVisible()
  await expect(grace.getByRole('navigation', { name: 'Buyers and applications' })).toHaveCount(0)
  await expect(grace.getByRole('button', { name: 'Send application form' })).toHaveCount(0)

  await grace.goto('/sales/applications')
  await expect(grace.getByRole('heading', { name: NOT_FOUND })).toBeVisible()
  await grace.goto('/sales/applications?sheet=send')
  await expect(grace.getByRole('heading', { name: NOT_FOUND })).toBeVisible()
  await grace.goto(`/settings/application-form?company=${fixture.entities.victoria.id}`)
  await expect(grace.getByRole('heading', { name: NOT_FOUND })).toBeVisible()

  // No Settings section, no ⌘K entries and nothing on a unit's ⋯.
  await grace.goto('/settings/my-security')
  await expect(grace.getByRole('link', { name: 'Application form' })).toHaveCount(0)
  await grace.goto(`/sales/units/${await firstForSale(grace, fixture)}`)
  await expect(grace.getByRole('button', { name: 'Edit' }).first()).toBeVisible()
  // Grace can't archive, so without Send there's nothing for a ⋯ to hold.
  await expect(grace.getByRole('button', { name: 'More actions' })).toHaveCount(0)
  const palette = grace.getByRole('dialog', { name: 'Search or run a command' })
  await grace.getByRole('button', { name: /Search or run a command/ }).click()
  await palette.getByRole('combobox').fill('application')
  await expect(
    palette.getByRole('option', { name: 'Send application form' }).filter(notAskRow),
  ).toHaveCount(0)
  await expect(
    palette.getByRole('option', { name: 'Go to Applications' }).filter(notAskRow),
  ).toHaveCount(0)
  await expect(
    palette.getByRole('option', { name: /Application form/ }).filter(notAskRow),
  ).toHaveCount(0)
})

async function firstForSale(page: Page, fixture: SalesFixture): Promise<string> {
  const units = await api<{ items: { id: string; listPrice: string | null; blocked: boolean }[] }>(
    page,
    'sales/units/list',
    {
      projectId: fixture.projects[VG],
      status: 'available',
      page: 1,
      pageSize: 20,
      sort: 'number',
      dir: 'asc',
    },
  )
  const unit = units.items.find((u) => u.listPrice !== null && !u.blocked)
  if (!unit) throw new Error('No unit for sale on Victoria Gardens')
  return unit.id
}
