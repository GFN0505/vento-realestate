import {
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test'
import type { AllocationsFixture } from './allocations'
import { runFixture } from './fixtures'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Ask e2e support (brick 1, J-AI-03): the `ask` fixture, an internal organization (so `ai.ask`
 * is on) with the overdue golden thread. Answers come from the API's scripted mock (lane B):
 * "How much is overdue…" → the overdue figure and an Overdue buyers link; "Approve the
 * reschedule for SUB-…" → can't change, with an Approvals link; "How do I run payroll?" → the
 * no-help reply; "[mock: fail]" → the try-again message. Phones are 375 px wide.
 */

export { expect }

type Person = { email: string; name: string; totpSecret?: string }

export type AskFixture = Omit<AllocationsFixture, 'members'> & {
  members: AllocationsFixture['members'] & { limited: Person }
  limitedTo: { company: string; project: string }
  /**
   * Brick 2 (plan §10, `createAskFixture`): a rescheduled sale in Parkview, a sale outside the
   * limited member's project, a unit for the unit page, then (PR 2) a parcel and a project.
   * References as the pages show them.
   */
  records: {
    rescheduled: { id: string; reference: string }
    outOfScope: { id: string; reference: string }
    unit: { id: string; number: string; project: string }
    /**
     * PR 2: P-0012 in Lekki Pearl (outside the limited member's Parkview). Its name carries a
     * person ("Plot 22, Folu Ayo") and is here only so a spec can check it never shows in Ask.
     */
    parcel: { id: string; reference: string; name: string }
    project: { id: string; name: string }
  }
}

type Role = keyof AskFixture['members']

export const PHONE_WIDTH = 375

export const test = base.extend<{ fixture: AskFixture; signIn: (role: Role) => Promise<Page> }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<AskFixture>('ask'))
  },
  signIn: async ({ browser, fixture }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    await use(async (role) => {
      const context = await browser.newContext({ ...testInfo.project.use })
      contexts.push(context)
      const page = await context.newPage()
      if (testInfo.project.name === 'mobile') {
        await page.setViewportSize({ width: PHONE_WIDTH, height: 812 })
      }
      await stubTiles(page)
      const member = fixture.members[role]
      if (!member) throw new Error(`No ${role} in the ask fixture`)
      await signInAs(page, member, fixture.password)
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

export const isPhone = (testInfo: { project: { name: string } }) =>
  testInfo.project.name === 'mobile'

/** The spec's fixed copy (packages/shared/src/ask/catalog.ts), as the panel shows it. */
export const COPY = {
  empty:
    'Ask about sales, collections, projects, land or finance. I only read; I never change anything.',
  working: 'Working it out…',
  footer: 'Ask can be wrong. Check the page before you act.',
  unavailable: "Ask isn't answering right now. Try again shortly.",
  noHelp: "Vento Real Estate's help doesn't cover that yet, so I won't guess the steps.",
  placeholder: 'Ask about your business',
}

export const panelOf = (page: Page): Locator => page.getByRole('dialog', { name: /^Ask/ })

export const composerOf = (page: Page): Locator =>
  panelOf(page).getByRole('textbox', { name: COPY.placeholder })

/** ⌘K, type the question, Tab: the panel opens with it sent. */
export async function askFromPalette(page: Page, question: string) {
  await page.getByRole('button', { name: /Search or run a command/ }).click()
  const palette = page.getByRole('dialog', { name: 'Search or run a command' })
  await palette.getByRole('combobox').fill(question)
  await expect(palette.getByRole('option', { name: /^Ask “/ })).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(palette).toBeHidden()
  await expect(panelOf(page)).toBeVisible()
}

/** Types a follow-up and sends it with Enter. */
export async function askInPanel(page: Page, question: string) {
  await composerOf(page).fill(question)
  await composerOf(page).press('Enter')
}

/** The thread's turns (not the links' rows inside them). */
export const turnsOf = (page: Page): Locator =>
  panelOf(page).getByRole('region', { name: 'Conversation' }).locator(':scope > ol > li')

/** The newest turn in the thread. */
export const lastTurnOf = (page: Page): Locator => turnsOf(page).last()

/** Opens Ask from the phones' More sheet. */
export async function openFromMore(page: Page) {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Ask AI' }).click()
  await expect(panelOf(page)).toBeVisible()
}

/** Answers every ask with this reply (limit, full) until `release()`, as the server words it. */
export async function replyWith(page: Page, reply: { kind: string; answer: string }, full = false) {
  let on = true
  await page.route('**/rpc/ask/ask', async (route) => {
    if (!on) return route.continue()
    const { json } = route.request().postDataJSON() as { json: { question: string } }
    const turn = {
      id: null,
      position: null,
      askedAt: new Date().toISOString(),
      question: json.question,
      reply: { ...reply, basis: null, suggestions: [], links: [] },
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ json: { conversationId: null, turn, full } }),
    })
  })
  return {
    release: () => {
      on = false
    },
  }
}

/** Waits for the newest answer (the working line gone). */
export async function answered(page: Page): Promise<Locator> {
  const turn = lastTurnOf(page)
  await expect(turn.getByText(COPY.working)).toBeHidden({ timeout: 30_000 })
  return turn
}
