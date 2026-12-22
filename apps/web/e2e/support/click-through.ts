import type { Page } from '@playwright/test'

/*
 * Screenshots for the owner's click-through, written only when CLICK_THROUGH_DIR is set, so
 * ordinary runs stay fast and leave nothing behind.
 */
export async function shot(page: Page, name: string) {
  const dir = process.env.CLICK_THROUGH_DIR
  if (!dir) return
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true })
}
