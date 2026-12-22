import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'
import { runFixture } from './fixtures'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'
import type { VendorsFixture } from './vendors'

/*
 * Requests and purchase orders e2e support (Projects slice 4 PR 5). Each test gets its own
 * organization (`procurement`): the vendors fixture's people (Kunle the PM, Halima limited to
 * Victoria Gardens Phase 2, Aisha in Finance, Olumide the owner) plus Tobi the viewer, the
 * organization's default PO rules (over ₦5m Finance; over ₦20m Finance, then Owner), one open
 * request by Halima and Victoria Gardens Phase 2's POs in draft, waiting, rejected (with a
 * comment), approved (deliver by `today`), cancelled, partly received (150 of 400 bags) and
 * received (all 200), both due `today`. Dates count from the fixture's `today`.
 */

export { expect }

type PoSeed = { id: string; reference: string; total: string }

export type ProcurementFixture = Omit<VendorsFixture, 'members'> & {
  members: VendorsFixture['members'] & {
    viewer: { email: string; name: string; totpSecret?: undefined }
  }
  boqItemId: string
  cementBoqQuantity: string
  request: { id: string; reference: string; quantity: string }
  pos: {
    draft: PoSeed
    waiting: PoSeed
    rejected: PoSeed
    approved: PoSeed
    cancelled: { id: string; reference: string }
    /** 400 bags, deliver by `today`; 150 received (its receipt's number). */
    partlyReceived: PoSeed & { receipt: string }
    /** 200 bags, deliver by `today`; all received. */
    received: PoSeed & { receipt: string }
  }
}

type Role = keyof ProcurementFixture['members']

type Fixtures = {
  fixture: ProcurementFixture
  /** A page signed in as that person, on its own browser context (desktop or phone). */
  signIn: (role: Role) => Promise<Page>
}

export const test = base.extend<Fixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<ProcurementFixture>('procurement'))
  },
  signIn: async ({ browser, fixture, viewport }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    await use(async (role) => {
      const context = await browser.newContext({
        ...testInfo.project.use,
        ...(viewport && { viewport }),
      })
      contexts.push(context)
      const page = await context.newPage()
      await stubTiles(page)
      const person = fixture.members[role] as {
        email: string
        totpSecret?: string | undefined
      }
      await signInAs(page, person, fixture.password)
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

export const VICTORIA = 'Victoria Gardens Phase 2'

/** A project's Purchases tab, with its heading waiting. */
export async function openPurchases(page: Page, fixture: ProcurementFixture, extra = '') {
  const id = fixture.projects[VICTORIA]
  if (!id) throw new Error('The fixture has no Victoria Gardens Phase 2')
  await page.goto(`/projects/${id}?tab=purchases${extra}`)
  // A sheet over the tab hides it from the accessibility tree: the spec waits for the sheet.
  if (!extra.includes('request=')) {
    await expect(page.getByRole('region', { name: 'Purchases' })).toBeVisible()
  }
}

/** A purchase order's page, with its reference as the heading. */
export async function openPo(page: Page, po: { id: string; reference: string }, search = '') {
  await page.goto(`/purchase-orders/${po.id}${search}`)
  await expect(page.getByRole('heading', { name: po.reference, level: 1 })).toBeVisible()
}

/** The visible one of a pair (desktop header and sticky phone bar share a name). */
export const visible = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name }).locator('visible=true').first()

/**
 * Decides a waiting PO as the person on `page`: from the PO's "See the request" to the inbox
 * detail, then Approve (with its confirm, for money) or Reject with a comment.
 */
export async function decideOnPo(
  page: Page,
  po: { id: string; reference: string },
  decision: 'approve' | 'reject',
  comment = '',
) {
  await openPo(page, po)
  await page.getByRole('link', { name: 'See the request' }).click()
  await expect(page.getByRole('heading', { name: 'Approvals', level: 1 })).toBeVisible()
  if (comment) await page.getByLabel(/^Comment/).fill(comment)
  if (decision === 'reject') {
    await page.getByRole('button', { name: 'Reject', exact: true }).click()
    return
  }
  await page
    .getByRole('button', { name: /^Approve .*PO$/ })
    .locator('visible=true')
    .first()
    .click()
  const confirm = page.getByRole('alertdialog')
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.getByRole('button', { name: /^Approve/ }).click()
  }
}

/** A call to the API as the signed-in person; a refusal throws with its message. */
export async function api<T>(page: Page, path: string, input: unknown): Promise<T> {
  const result = await page.evaluate(
    async ({ path, input }) => {
      const response = await fetch(`/rpc/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ json: input }),
      })
      return { ok: response.ok, body: (await response.json()) as { json: unknown } }
    },
    { path, input },
  )
  if (!result.ok) throw new Error(`${path} refused: ${JSON.stringify(result.body.json)}`)
  return result.body.json as T
}
