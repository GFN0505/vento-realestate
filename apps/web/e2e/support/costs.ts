import { expect, type Page } from '@playwright/test'
import { runFixture } from './fixtures'

/*
 * BoQ, budget and material rates e2e support (Projects slice 3). The projects fixture already
 * seeds the golden thread's costs through the real services: Victoria Gardens Phase 2's
 * ₦3,100,000,000 BoQ (original ₦3,050,000,000, Superstructure revised from ₦880,000,000 to
 * ₦930,000,000), Parkview Residences' ₦1,600,000,000 (kept at construction start), Abuja Heights'
 * ₦420,000,000 in planning (no original yet) and Lekki Pearl with no BoQ; seven materials, Cement
 * 42.5R ending at ₦9,800 against a BoQ rate of ₦8,600 (↑ 14.0%).
 *
 * Original budgets are fixed once kept, so states the seed lacks come from fresh projects added
 * by the `costs` fixture rather than from resetting anything.
 */

export type UnbaselinedProject = { projectId: string; name: string; total: string }

/** Ikoyi Court: in construction with a ₦1,250,000,000 BoQ and no original budget. */
export const addUnbaselinedProject = (organizationId: string) =>
  runFixture<UnbaselinedProject>('costs', organizationId, 'unbaselined')

/** Opens a project's BoQ or Budget vs actual tab and waits for its heading. */
export async function openCostsTab(
  page: Page,
  projectId: string,
  name: string,
  tab: 'boq' | 'budget',
  search = '',
) {
  await page.goto(`/projects/${projectId}?tab=${tab}${search}`)
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
  await expect(
    page.getByRole('tab', { name: tab === 'boq' ? 'BoQ' : 'Budget vs actual' }),
  ).toHaveAttribute('aria-selected', 'true')
}

/** Add item: the summary's button on desktop, the sticky one on phones, the empty state's when empty. */
export const addItemButton = (page: Page) =>
  page.getByRole('button', { name: 'Add item' }).locator('visible=true').first()

/** The BoQ item sheet. */
export const itemSheet = (page: Page, title: 'Add BoQ item' | 'Edit BoQ item') =>
  page.getByRole('dialog', { name: title })

/** Add quote: the header's button on desktop, the sticky one on phones. */
export const addQuoteButton = (page: Page) =>
  page.getByRole('button', { name: 'Add quote' }).locator('visible=true').first()
