import type { Page, TestInfo } from '@playwright/test'
import { expectAccessible, expectNoSidewaysScroll } from '../support/allocation-click'
import { answered, expect, isPhone, lastTurnOf, panelOf, test } from '../support/ask'

// Ask on Home (owner, 25 Dec 2026; CHANGES): the card under the greeting. A suggestion opens the
// panel with it asked; a typed question goes the same way on Return and the box empties. Sales
// has no Ask, so no card. 1280 and 375 px; axe light and dark; screenshots in both themes.

test.setTimeout(180_000)

const cardOf = (page: Page) => page.getByRole('region', { name: 'Ask AI' })

async function shoot(page: Page, testInfo: TestInfo, name: string) {
  // Colours ease for 150 ms after a theme flip (axe's): let them settle before each shot.
  await page.waitForTimeout(400)
  await testInfo.attach(`${name} light`, {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  await page.evaluate(() => {
    document.documentElement.classList.add('dark')
    document.documentElement.style.colorScheme = 'dark'
  })
  await page.waitForTimeout(400)
  await testInfo.attach(`${name} dark`, { body: await page.screenshot(), contentType: 'image/png' })
  await page.evaluate(() => {
    document.documentElement.classList.remove('dark')
    document.documentElement.style.colorScheme = 'light'
  })
}

test('Olumide asks from the card on Home: a suggestion, then a typed question', async ({
  signIn,
}, testInfo) => {
  const olumide = await signIn('owner')
  const card = cardOf(olumide)
  await expect(card).toBeVisible()
  await expect(card.getByText('A short answer from your own figures')).toBeVisible()
  const chips = card.getByRole('list', { name: 'Try asking' }).getByRole('button')
  await expect(chips.first()).toBeVisible()
  // Three from 640 px, two on phones (the third is hidden there).
  await expect(chips.filter({ visible: true })).toHaveCount(isPhone(testInfo) ? 2 : 3)
  await expectNoSidewaysScroll(olumide)
  await expectAccessible(olumide)
  await shoot(olumide, testInfo, 'home card')

  const suggestion = (await chips.first().textContent())?.trim() ?? ''
  await chips.first().click()
  await expect(panelOf(olumide)).toBeVisible()
  await expect(lastTurnOf(olumide)).toContainText(suggestion)
  await answered(olumide)
  await olumide.keyboard.press('Escape')
  await expect(panelOf(olumide)).toBeHidden()

  const box = card.getByRole('textbox', { name: 'Ask about your business' })
  await expect(card.getByRole('button', { name: 'Send' })).toHaveAttribute('aria-disabled', 'true')
  await box.fill('How much is overdue in Lekki Pearl?')
  await box.press('Enter')
  await expect(lastTurnOf(olumide)).toContainText('How much is overdue in Lekki Pearl?')
  await answered(olumide)
  // The panel is modal, so the card is reachable again once it closes.
  await olumide.keyboard.press('Escape')
  await expect(panelOf(olumide)).toBeHidden()
  await expect(box).toHaveValue('')
})

test('Sales has no Ask, so Home has no Ask card', async ({ signIn }) => {
  const tunde = await signIn('sales')
  await expect(tunde.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(cardOf(tunde)).toHaveCount(0)
})
