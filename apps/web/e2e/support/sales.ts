import {
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test'
import { runFixture } from './fixtures'
import type { ProjectsFixture } from './projects'
import { signInAs } from './sign-in'
import { stubTiles } from './stub-tiles'

/*
 * Sales e2e support (slice 1). Every test gets its own organization (the `sales` fixture: the
 * projects fixture, the golden thread's units and price lists, and an empty "E2E Gardens" with
 * Blocks A–C), so J-SAL-01's units never clash with the seed's.
 */

export { expect }

/** Kemi Adebayo, an Auditor: Settings and Sales view, nothing more. */
export type SalesFixture = Omit<ProjectsFixture, 'members'> & {
  members: ProjectsFixture['members'] & { auditor: { email: string; name: string } }
}

export const GARDENS = 'E2E Gardens'

type Role = keyof SalesFixture['members']

export const test = base.extend<{ fixture: SalesFixture; signIn: (role: Role) => Promise<Page> }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured first argument.
  fixture: async ({}, use) => {
    await use(runFixture<SalesFixture>('sales'))
  },
  signIn: async ({ browser, fixture }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    await use(async (role) => {
      const context = await browser.newContext({ ...testInfo.project.use })
      contexts.push(context)
      const page = await context.newPage()
      await stubTiles(page)
      await signInAs(page, fixture.members[role], fixture.password)
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

export function gardensOf(fixture: SalesFixture): string {
  const id = fixture.projects[GARDENS]
  if (!id) throw new Error('The sales fixture has no E2E Gardens')
  return id
}

/** The visible one of a pair (the header's button and the phone's sticky bar share a name). */
export const visible = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole('button', { name }).locator('visible=true').first()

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

/**
 * One run of units in Add units: its block, From and To, and an existing type or a new one
 * (name, bedrooms and size), typed into row `index` (0-based).
 */
export async function fillRun(
  sheet: Locator,
  index: number,
  run: {
    block: string
    from: string
    to: string
    type: string
    newType?: { bedrooms: string; size: string }
  },
) {
  const row = sheet.getByRole('group', { name: `Row ${index + 1}` })
  await row.getByLabel('Block').fill(run.block)
  await row.getByLabel('From').fill(run.from)
  await row.getByLabel('To').fill(run.to)
  if (run.newType) {
    await row.getByLabel('Type', { exact: true }).selectOption({ label: 'New type…' })
    await row.getByLabel('New type name').fill(run.type)
    await row.getByLabel('Bedrooms').fill(run.newType.bedrooms)
    await row.getByLabel('Size (m²)').last().fill(run.newType.size)
  } else {
    await row.getByLabel('Type', { exact: true }).selectOption({ label: run.type })
  }
}
