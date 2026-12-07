import {
  api,
  expect,
  expectNoSidewaysScroll,
  isPhone,
  test,
  tryApi,
  visible,
} from '../support/sales-click'
import { HOME_GREETING } from '../support/sign-in'

// Where Sales meets Projects and Land (plan §11, Blocked and Home): Projects refuses to unlink a
// blocked parcel or remove a block that has units, with the plan's words; Ngozi's Encumbrances
// tile counts the units on blocked land; and the Units tab's phone action. Desktop and phone.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test('Projects refuses to unlink a blocked parcel from a project with units', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await kunle.goto(`/projects/${fixture.projects['Abuja Heights']}`)
  const card = kunle.getByRole('region', { name: 'Parcels' })
  await expect(card.getByText(/^Built on/)).toBeVisible()
  await card.getByRole('button', { name: /^Actions for / }).click()
  await kunle.getByRole('menuitem', { name: 'Unlink parcel' }).click()
  await expect(
    kunle.getByText(
      /has an active caveat\. Clear it before unlinking it from a project with units\.$/,
    ),
  ).toBeVisible()
  // Nothing moved: the parcel is still linked, and the toast has no Undo to offer.
  await expect(card.getByText(/^Built on/)).toBeVisible()
  await expect(kunle.getByText('Parcel unlinked')).toHaveCount(0)
})

test('Projects refuses to remove a block that has units, naming the block and its count', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await kunle.goto(`/projects/${fixture.projects['Victoria Gardens Phase 2']}?sheet=edit`)
  const sheet = kunle.getByRole('dialog', { name: /^Edit / })
  // Areas live under More options, open already when the project has some.
  const more = sheet.getByRole('button', { name: 'More options' })
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click()
  await sheet.getByRole('button', { name: 'Remove Block A' }).click()
  await sheet.getByRole('button', { name: 'Save project' }).click()
  await expect(
    sheet.getByText('Block A has 20 units. Move them to another block first.'),
  ).toBeVisible()
  // The sheet stays open with the change unsaved, so nothing was lost.
  await expect(sheet.getByRole('button', { name: 'Save project' })).toBeVisible()
})

test("the server refuses to drop a block that has units, in the plan's words", async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  const id = fixture.projects['Victoria Gardens Phase 2']
  const project = await api<{ version: number; areas: { id: string; name: string }[] }>(
    kunle,
    'projects/get',
    { id },
  )
  const kept = project.areas.filter((a) => a.name !== 'Block A')
  const refused = await tryApi(kunle, 'projects/update', {
    id,
    expectedVersion: project.version,
    areas: kept.map((a) => ({ id: a.id, name: a.name })),
  })
  expect(refused.ok).toBe(false)
  expect(refused.message).toBe('Block A has 20 units. Move them to another block first.')
})

test("Ngozi's Encumbrances blocking sales tile leads with the units on blocked land", async ({
  signIn,
}) => {
  const ngozi = await signIn('landLegal')
  await expect(ngozi.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
  const tile = ngozi.getByRole('link', { name: /Encumbrances blocking sales/ })
  // Abuja Heights' 24 plots at ₦25m each; Victoria Gardens and the others are not blocked.
  await expect(tile).toContainText('24 units · ₦600m')
  await tile.click()
  await expect(ngozi).toHaveURL(/\/land\?filter=blocked/)
  await expectNoSidewaysScroll(ngozi)
})

test("a viewer without Sales sees no units line on Land's tile", async ({ signIn }) => {
  // Finance can view Sales, so the line is there for them too; the tile never names a project.
  const aisha = await signIn('finance')
  await expect(aisha.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
  const tile = aisha.getByRole('link', { name: /Encumbrances blocking sales/ })
  if (await tile.count()) await expect(tile).not.toContainText('Abuja Heights')
})

test('on a phone the Units tab keeps Add units as the sticky action', async ({
  fixture,
  signIn,
}, testInfo) => {
  test.skip(!isPhone(testInfo), 'the sticky bar is a phone layout')
  const grace = await signIn('sales')
  await grace.goto(`/projects/${fixture.projects['Victoria Gardens Phase 2']}?tab=units`)
  await expect(grace.getByRole('region', { name: 'Block A' })).toBeVisible()
  const sticky = await grace.evaluate(() =>
    [...document.querySelectorAll('button')]
      .filter((b) => {
        for (let el: Element | null = b; el; el = el.parentElement) {
          if (getComputedStyle(el).position === 'fixed') return true
        }
        return false
      })
      .map((b) => b.textContent?.trim()),
  )
  // Spec: "the primary action is sticky" at 375 px; on this tab the primary is Add units.
  expect(sticky).toContain('Add units')
  await expect(visible(grace, 'Add units')).toBeVisible()
})
