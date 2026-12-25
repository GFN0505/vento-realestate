import type { Page } from '@playwright/test'
import { expectAccessible, expectNoSidewaysScroll } from '../support/allocation-click'
import {
  answered,
  askFromPalette,
  askInPanel,
  expect,
  isPhone,
  openFromMore,
  panelOf,
  test,
} from '../support/ask'
import { expectTheme, useDark as startDark } from '../support/sales-click'

// Ask about one record (Ask brick 2 PR 1, J-AI-03 steps 6–7; plan §11 "E2E"): why a sale was
// rescheduled, with a "SUB-… · Activity" link that lands on the sale's Activity section; a
// follow-up on the same sale; "this sale" taken from the page; the record-page example on a sale
// and a unit; the Parkview-limited member's not-found sentence. Desktop and 375 px (the mobile
// project), light and dark. Answers come from the API's scripted mock (record rules).

test.setTimeout(180_000)

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const activityLink = (reference: string) => new RegExp(`^${literal(reference)} · Activity`)

async function openAsk(page: Page, phone: boolean) {
  if (phone) await openFromMore(page)
  else await page.getByRole('button', { name: 'Ask AI' }).click()
  await expect(panelOf(page)).toBeVisible()
}

/** The record page landed on its Activity section: in view, heading focused, address tidy. */
async function expectOnActivity(page: Page) {
  const heading = page.getByRole('heading', { level: 2, name: 'Activity', exact: true })
  await expect(heading).toBeFocused()
  await expect(heading).toBeInViewport()
  await expect(page).not.toHaveURL(/activity=1/)
}

test('why a sale was rescheduled links to its Activity, and a follow-up stays on it', async ({
  signIn,
  fixture,
}, testInfo) => {
  const { id, reference } = fixture.records.rescheduled
  const olumide = await signIn('owner')
  await askFromPalette(olumide, `Why was ${reference} rescheduled?`)
  const turn = await answered(olumide)
  await expect(turn).toContainText(reference)
  await turn.getByRole('link', { name: activityLink(reference) }).click()

  await expect(olumide).toHaveURL(new RegExp(`/sales/subscriptions/${id}`))
  await expect(panelOf(olumide)).toBeHidden()
  await expectOnActivity(olumide)
  // The address dropped `activity`, so a refresh doesn't land again.
  await olumide.reload()
  await expect(olumide.getByRole('heading', { level: 1 })).toContainText(reference)
  await expect(
    olumide.getByRole('heading', { level: 2, name: 'Activity', exact: true }),
  ).not.toBeFocused()

  await openAsk(olumide, isPhone(testInfo))
  await askInPanel(olumide, 'How much does it still owe?')
  const followUp = await answered(olumide)
  await expect(followUp).toContainText(reference)
  await expect(followUp).toContainText(/₦|£|\$/)

  // The facts link opens the sale itself, with no landing on Activity, and closes the panel.
  await followUp.getByRole('link', { name: new RegExp(`^${literal(reference)}$`) }).click()
  await expect(panelOf(olumide)).toBeHidden()
  await expect(olumide).toHaveURL(new RegExp(`/sales/subscriptions/${id}$`))
})

test('on a sale’s page the first example names it, and "this sale" means that sale', async ({
  signIn,
  fixture,
}, testInfo) => {
  const { id, reference } = fixture.records.rescheduled
  const olumide = await signIn('owner')
  await olumide.goto(`/sales/subscriptions/${id}`)
  await expect(olumide.getByRole('heading', { level: 1 })).toContainText(reference)
  await openAsk(olumide, isPhone(testInfo))
  const examples = panelOf(olumide).getByRole('region', { name: 'Try asking' }).getByRole('button')
  await expect(examples.first()).toHaveAccessibleName(`What happened on ${reference}?`)

  await askInPanel(olumide, 'Why was this sale rescheduled?')
  const turn = await answered(olumide)
  await expect(turn).toContainText(reference)
  await expect(turn.getByRole('link', { name: activityLink(reference) })).toBeVisible()
})

test('on a unit’s page the first example names the unit, and its answer opens the unit', async ({
  signIn,
  fixture,
}, testInfo) => {
  const { id, number } = fixture.records.unit
  const olumide = await signIn('owner')
  await olumide.goto(`/sales/units/${id}`)
  await expect(olumide.getByRole('heading', { level: 1 })).toContainText(number)
  await openAsk(olumide, isPhone(testInfo))
  const examples = panelOf(olumide).getByRole('region', { name: 'Try asking' }).getByRole('button')
  await expect(examples.first()).toContainText(number)

  await examples.first().click()
  const turn = await answered(olumide)
  await expect(turn).toContainText(number)
  await turn
    .getByRole('link', { name: new RegExp(`^Unit ${literal(number)}`) })
    .first()
    .click()
  // A price answer opens the unit's top (List price, Price history), not its Activity. It's the
  // page already open, so the panel closes onto its title and the history entry is replaced.
  await expect(olumide).toHaveURL(new RegExp(`/sales/units/${id}$`))
  await expect(panelOf(olumide)).toBeHidden()
  await expect(olumide.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(olumide.getByRole('heading', { level: 2, name: 'Price history' })).toBeVisible()
  await olumide.goBack()
  await expect(olumide).not.toHaveURL(new RegExp(`/sales/units/${id}`))
})

test('a Parkview-limited member gets the not-found sentence for a sale outside their limits', async ({
  signIn,
  fixture,
}) => {
  const { reference } = fixture.records.outOfScope
  const bisi = await signIn('limited')
  await askFromPalette(bisi, `Why was ${reference} rescheduled?`)
  const turn = await answered(bisi)
  await expect(turn).toContainText(`I can't find ${reference} among the sales you can open.`)
  await expect(turn.getByRole('link', { name: activityLink(reference) })).toHaveCount(0)
})

for (const theme of ['light', 'dark'] as const) {
  test(`a sale opened at its Activity, in ${theme}: no sideways scroll, axe clean`, async ({
    signIn,
    fixture,
  }, testInfo) => {
    const { id } = fixture.records.rescheduled
    const olumide = await signIn('owner')
    if (theme === 'dark') await startDark(olumide)
    await olumide.goto(`/sales/subscriptions/${id}?activity=1`)
    await expectTheme(olumide, theme)
    await expectOnActivity(olumide)
    await expectNoSidewaysScroll(olumide)
    await expectAccessible(olumide)
    await testInfo.attach(`sale-activity-${theme}-${isPhone(testInfo) ? 'phone' : 'desktop'}`, {
      body: await olumide.screenshot(),
      contentType: 'image/png',
    })
  })
}
