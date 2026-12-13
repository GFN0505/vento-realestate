import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { settle } from '../support/projects'
import { expect, gardensOf, test } from '../support/sales'
import { flowOf, openUnitSheet, test as subscriptionsTest } from '../support/subscriptions'

// Serious and critical axe violations fail the build on Sales' screens, in both themes. The phone
// project is 375 px wide and the desktop one 1280 px, so each runs both widths.

async function expectNoSeriousViolations(page: Page) {
  await settle(page)
  const { violations } = await new AxeBuilder({ page }).analyze()
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
  ).toEqual([])
}

for (const theme of ['light', 'dark'] as const) {
  test(`Units, the unit sheet, Add units and Price lists pass axe (${theme})`, async ({
    fixture,
    signIn,
  }) => {
    const grace = await signIn('sales')
    if (theme === 'dark')
      await grace.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
    const victoria = fixture.projects['Victoria Gardens Phase 2']

    await grace.goto(`/sales/units?project=${victoria}`)
    await expect(grace.getByRole('region', { name: 'Block A' })).toBeVisible()
    await expectNoSeriousViolations(grace)

    await grace.getByRole('button', { name: /^A-01,/ }).click()
    await expect(grace.getByRole('dialog', { name: 'Unit A-01' })).toBeVisible()
    await expectNoSeriousViolations(grace)

    await grace.goto(`/sales/units?project=${victoria}&view=list`)
    await expect(grace.getByText('A-01').first()).toBeVisible()
    await expectNoSeriousViolations(grace)

    await grace.goto(`/sales/units?project=${gardensOf(fixture)}&sheet=add`)
    await expect(grace.getByRole('dialog', { name: 'Add units' })).toBeVisible()
    await expectNoSeriousViolations(grace)

    await grace.goto(`/sales/price-lists?project=${victoria}`)
    await expect(grace.getByText('A signed price never changes.')).toBeVisible()
    await expectNoSeriousViolations(grace)
  })
}

test("Abuja Heights' units read Blocked · caveat, with Land's banner", async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto(`/sales/units?project=${fixture.projects['Abuja Heights']}`)
  await expect(
    grace.getByRole('note').filter({ hasText: /caveat .* blocks new sales on Abuja Heights/ }),
  ).toBeVisible()
  await expect(grace.getByRole('button', { name: /^AH-01, .*, Blocked, / })).toBeVisible()
  await grace.getByRole('button', { name: /^AH-01,/ }).click()
  await expect(grace.getByRole('dialog', { name: 'Unit AH-01' })).toContainText('Blocked · caveat')
})

for (const theme of ['light', 'dark'] as const) {
  subscriptionsTest(
    `Subscriptions, a subscription, New subscription and a hold pass axe (${theme})`,
    async ({ fixture, signIn }) => {
      const grace = await signIn('sales')
      if (theme === 'dark')
        await grace.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))

      await grace.goto('/sales/subscriptions')
      await expect(grace.getByRole('link', { name: /Adaeze Okonkwo/ }).first()).toBeVisible()
      await expectNoSeriousViolations(grace)

      await grace
        .getByRole('link', { name: /Adaeze Okonkwo/ })
        .first()
        .click()
      await expect(grace.getByRole('heading', { level: 1, name: /^SUB-/ })).toBeVisible()
      await expectNoSeriousViolations(grace)

      const sheet = await openUnitSheet(grace, fixture.projects['Lekki Pearl'] ?? '', 'C-05')
      await expect(sheet.getByRole('heading', { name: /^Reserved for Ifeoma Nnaji/ })).toBeVisible()
      await expectNoSeriousViolations(grace)

      await grace.goto(`/sales/subscriptions?sheet=new`)
      const flow = flowOf(grace)
      await flow.getByRole('searchbox', { name: 'Unit' }).fill('A-2')
      await flow
        .getByRole('button', { name: /^A-2\d ·/ })
        .first()
        .click()
      await flow.getByRole('button', { name: 'Next' }).click()
      await flow.getByRole('searchbox', { name: 'Buyer' }).fill('Tunde')
      await flow.getByRole('button', { name: /^Tunde Bakare/ }).click()
      await flow.getByRole('button', { name: 'Next' }).click()
      await flow.getByRole('button', { name: 'GBP' }).click()
      await expect(flow.getByText('Exchange rate')).toBeVisible()
      await expectNoSeriousViolations(grace)
      await flow.getByRole('button', { name: 'NGN' }).click()
      await flow.getByRole('button', { name: 'Next' }).click()
      await expect(flow.getByRole('heading', { name: /^Schedule/ })).toBeVisible()
      await expectNoSeriousViolations(grace)
    },
  )
}
