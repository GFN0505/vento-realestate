import type { Page } from '@playwright/test'
import {
  answered,
  askFromPalette,
  askInPanel,
  expect,
  isPhone,
  lastTurnOf,
  openFromMore,
  panelOf,
  test,
} from '../support/ask'

// Every link an Ask answer can carry (plan §8: "every link on desktop and 375 px"), clicked:
// it opens a real page the person can open (a heading, no 404 or "can't open"), the panel
// closes, and the thread is still there when Ask is opened again. Driven by the scripted mock's
// questions: overdue, prediction, approvals, a how-to with an article, and a refusal.

test.setTimeout(180_000)

const CASES = [
  {
    question: 'How much is overdue in Lekki Pearl?',
    link: /^Overdue buyers/,
    url: /\/sales\/overdue/,
  },
  {
    question: 'What will we collect next quarter if everyone pays?',
    link: /^Buyers who owe/,
    url: /\/finance\/buyers-who-owe/,
  },
  { question: 'What’s waiting for my approval?', link: /^Approvals/, url: /\/approvals/ },
  { question: 'Approve the reschedule for SUB-0098', link: /^Approvals/, url: /\/approvals/ },
]

async function reopen(page: Page, phone: boolean) {
  if (phone) await openFromMore(page)
  else await page.getByRole('button', { name: 'Ask AI' }).click()
}

for (const c of CASES) {
  test(`the link in the answer to “${c.question}” opens its page`, async ({ signIn }, testInfo) => {
    const olumide = await signIn('owner')
    await askFromPalette(olumide, c.question)
    const turn = await answered(olumide)
    await turn.getByRole('link', { name: c.link }).first().click()
    await expect(olumide).toHaveURL(c.url)
    await expect(panelOf(olumide)).toBeHidden()
    await expect(olumide.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(olumide.getByText('Page not found')).toHaveCount(0)
    // The thread waits for the next open, with the same link in it.
    await reopen(olumide, isPhone(testInfo))
    await expect(lastTurnOf(olumide).getByRole('link', { name: c.link }).first()).toBeVisible()
  })
}

test('a how-to answer links its help article’s page, and the page opens', async ({
  signIn,
}, testInfo) => {
  const olumide = await signIn('owner')
  await askFromPalette(olumide, 'How do I reschedule a payment plan?')
  const turn = await answered(olumide)
  const links = turn.getByRole('link')
  expect(await links.count()).toBeGreaterThan(0)
  await links.first().click()
  await expect(panelOf(olumide)).toBeHidden()
  await expect(olumide.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await expect(olumide.getByText('Page not found')).toHaveCount(0)
  await reopen(olumide, isPhone(testInfo))
  await expect(lastTurnOf(olumide)).toContainText('reschedule')
})

test('a Parkview-limited member’s overdue link opens the page they can open', async ({
  signIn,
}) => {
  const bisi = await signIn('limited')
  await askFromPalette(bisi, 'How much is overdue?')
  const turn = await answered(bisi)
  await turn
    .getByRole('link', { name: /^Overdue buyers/ })
    .first()
    .click()
  await expect(bisi).toHaveURL(/\/sales\/overdue/)
  await expect(bisi.getByRole('heading', { level: 1, name: 'Overdue buyers' })).toBeVisible()
  await expect(bisi.getByText('Page not found')).toHaveCount(0)
})

test('a yes about a module and a how-to with no article carry no links', async ({ signIn }) => {
  const olumide = await signIn('owner')
  await askFromPalette(olumide, 'Do we have sales?')
  const yes = await answered(olumide)
  await expect(yes).toContainText('switched on')
  await expect(yes.getByRole('link')).toHaveCount(0)
  await askInPanel(olumide, 'Where do I find an unknown thing?')
  const none = await answered(olumide)
  await expect(none.getByRole('link')).toHaveCount(0)
})

test('a screen reader hears the answer in the panel’s live region', async ({ signIn }) => {
  const olumide = await signIn('owner')
  await askFromPalette(olumide, 'How much is overdue in Lekki Pearl?')
  await answered(olumide)
  const live = panelOf(olumide)
    .getByRole('status')
    .filter({ hasText: /overdue/ })
  await expect(live).toHaveCount(1)
})
