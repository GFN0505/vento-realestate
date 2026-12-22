import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { pickFile } from './boq-import'
import { expect } from './buyers'
import { settle } from './projects'

/*
 * Import sales register e2e support (Sales slice 5 PR 4). A fictional register for E2E Gardens
 * (no types yet, Blocks A–C): 11 rows, 2 new types, Chidi Eze matched by phone, two sales without
 * a paid-as-at date, an unknown Block Z, and Ebube Holdings Ltd (flagged KYC) to skip. Every sale
 * is dated in 2025, before the import day.
 */
export const REGISTER_CSV = readFileSync(
  join(import.meta.dirname, '..', 'fixtures', 'sales-register-sample.csv'),
)

export const step = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** No serious or critical axe violations on the page as it stands. */
export async function expectAccessible(page: Page) {
  await settle(page)
  const { violations } = await new AxeBuilder({ page }).analyze()
  const bad = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
    [],
  )
}

/** Opens Import sales register for a project and waits for its heading. */
export async function openRegisterImport(page: Page, projectId: string) {
  await page.goto(`/sales/import?project=${projectId}`)
  await expect(page.getByRole('heading', { name: 'Import sales register', level: 1 })).toBeVisible()
}

/** Uploads the sample register and checks it: the page lands on Preview & fix. */
export async function toPreview(page: Page, projectId: string, fileName = 'gardens-register.csv') {
  await openRegisterImport(page, projectId)
  await pickFile(page, fileName, REGISTER_CSV, 'text/csv')
  await step(page, 'Next').click()
  await step(page, 'Check rows').click()
  await expect(page).toHaveURL(/step=preview&job=/)
  await expect(page.getByRole('status').filter({ hasText: 'need fixing' }).first()).toBeVisible()
}

export const NOT_FOUND = "We can't find that page"

/**
 * The *Fix many rows at once* list: on phones it's folded into one card, opened here first.
 */
export async function groupFixes(page: Page) {
  const card = page.getByRole('button', { name: /to fix for many rows at once$/ })
  if ((await card.count()) > 0 && (await card.getAttribute('aria-expanded')) === 'false') {
    await card.click()
  }
  return page.getByRole('list', { name: 'Fix many rows at once' })
}
