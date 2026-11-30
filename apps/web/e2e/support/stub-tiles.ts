import type { Page } from '@playwright/test'

/*
 * Map tiles never come from a provider in tests (slice 3 plan §11): the e2e API points tiles at
 * tiles.e2e.invalid (playwright.config.ts), and any image asked of another host is answered here,
 * with a blank 1×1 PNG, or with 500 to test a street map that fails.
 */

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)

/** Images from any host but this app's own. */
const OTHER_HOSTS_IMAGES =
  /^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])[^/]+\/.*\.(png|jpe?g|webp)(\?.*)?$/

export async function stubTiles(page: Page, answer: 'blank' | 'fail' = 'blank'): Promise<void> {
  await page.unroute(OTHER_HOSTS_IMAGES)
  await page.route(OTHER_HOSTS_IMAGES, (route) =>
    answer === 'fail'
      ? route.fulfill({ status: 500, body: '' })
      : route.fulfill({ status: 200, contentType: 'image/png', body: BLANK_PNG }),
  )
}
