import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { BUYERS, expect, fillPhone, openBuyer, sheetOf, test } from '../support/buyers'
import { settle } from '../support/projects'

// Serious and critical axe violations fail the build on the buyers and KYC screens (Sales slice
// 2), in both themes. The phone project is 375 px wide and the desktop one 1280 px.

test.setTimeout(150_000)

async function expectNoSeriousViolations(page: Page) {
  await settle(page)
  const { violations } = await new AxeBuilder({ page }).analyze()
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
  ).toEqual([])
}

for (const theme of ['light', 'dark'] as const) {
  test(`Buyers, Contacts, a buyer's page, the buyer and KYC sheets and Verify pass axe (${theme})`, async ({
    fixture,
    signIn,
  }) => {
    const ngozi = await signIn('landLegal')
    if (theme === 'dark')
      await ngozi.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))

    await ngozi.goto('/sales/buyers')
    await expect(ngozi.getByText(BUYERS.chidi).first()).toBeVisible()
    await expectNoSeriousViolations(ngozi)

    await ngozi.goto('/contacts')
    await expect(ngozi.getByText(BUYERS.chidi).first()).toBeVisible()
    await expectNoSeriousViolations(ngozi)

    await openBuyer(ngozi, BUYERS.ifeoma)
    await expect(ngozi.getByText('Pending verification').first()).toBeVisible()
    await expectNoSeriousViolations(ngozi)

    await ngozi.getByRole('button', { name: 'Verify KYC' }).click()
    await expect(ngozi.getByRole('alertdialog')).toBeVisible()
    await expectNoSeriousViolations(ngozi)
    await ngozi.keyboard.press('Escape')

    await ngozi.getByRole('button', { name: 'Edit KYC' }).click()
    await expect(sheetOf(ngozi, 'Edit KYC')).toBeVisible()
    await expectNoSeriousViolations(ngozi)

    const grace = await signIn('sales')
    if (theme === 'dark')
      await grace.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
    await grace.goto('/sales/buyers?sheet=add')
    const sheet = sheetOf(grace, 'Add buyer')
    await fillPhone(sheet, 'NG', fixture.vendor.phone)
    await expect(sheet.getByText(/This phone number belongs to/)).toBeVisible()
    await expectNoSeriousViolations(grace)
  })
}
