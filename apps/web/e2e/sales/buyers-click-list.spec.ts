import { buyerLink, openBuyer, sheetOf, toastOf, visibleButton } from '../support/buyers'
import {
  BUYERS,
  expect,
  expectNoSidewaysScroll,
  expectTapTarget,
  expectTheme,
  isPhone,
  test,
} from '../support/buyers-click'

// Click-through: Sales → Buyers (Sales slice 2 PR 2): the heading's count line, search, the
// where-they-live select, every KYC chip, Show archived, sorting, and archive and restore with
// Undo. 375 px on the mobile project, 1280 px on desktop, in both themes.

test.setTimeout(240_000)
// A click that can't land (covered, off screen) fails in 20 seconds with its reason, not at the end.
test.use({ actionTimeout: 20_000 })

const SEARCH = 'Search names, phones or emails'

test('Buyers: search, segment, every KYC chip and Show archived narrow the list and the address', async ({
  signInAt,
}) => {
  const ngozi = await signInAt('landLegal')
  await ngozi.goto('/sales/buyers')
  await expect(ngozi.getByText(/9 buyers · 1 pending verification · 1 flagged/)).toBeVisible()
  for (const name of Object.values(BUYERS)) await expect(buyerLink(ngozi, name)).toBeVisible()

  // Search by name, by phone digits and by email; blank brings everyone back.
  const search = ngozi.getByLabel(SEARCH)
  await search.fill('ifeoma')
  await expect(ngozi).toHaveURL(/q=ifeoma/)
  await expect(buyerLink(ngozi, BUYERS.ifeoma)).toBeVisible()
  await expect(buyerLink(ngozi, BUYERS.chidi)).toHaveCount(0)
  await search.fill('ebubeholdings')
  await expect(buyerLink(ngozi, BUYERS.ebube)).toBeVisible()
  await search.fill('')
  await expect(buyerLink(ngozi, BUYERS.chidi)).toBeVisible()

  // Where buyers live.
  const where = ngozi.getByLabel('Where buyers live')
  await where.selectOption({ label: 'Diaspora · UK' })
  await expect(ngozi).toHaveURL(/segment=diaspora_uk/)
  await expect(buyerLink(ngozi, BUYERS.chidi)).toBeVisible()
  await expect(buyerLink(ngozi, BUYERS.ifeoma)).toBeVisible()
  await expect(buyerLink(ngozi, BUYERS.adaeze)).toHaveCount(0)
  await where.selectOption({ label: 'Diaspora · US' })
  await expect(ngozi.getByText('No buyers match these filters.')).toBeVisible()
  await ngozi.getByRole('button', { name: 'Clear filters' }).click()
  await expect(ngozi).not.toHaveURL(/segment=/)
  await expect(where).toHaveValue('')

  // Each KYC chip, and what it shows.
  const chips: [string, string[]][] = [
    ['Not collected', [BUYERS.bola]],
    ['Pending verification', [BUYERS.ifeoma]],
    ['Verified', [BUYERS.adaeze, BUYERS.chidi, BUYERS.tunde, BUYERS.kelechi]],
    ['Flagged', [BUYERS.ebube]],
  ]
  for (const [label, names] of chips) {
    await ngozi.getByRole('button', { name: label, exact: true }).click()
    for (const name of names) await expect(buyerLink(ngozi, name)).toBeVisible()
  }
  await ngozi.getByRole('button', { name: 'Expired ID', exact: true }).click()
  await expect(ngozi.getByText('No buyers match these filters.')).toBeVisible()
  await ngozi.getByRole('button', { name: 'All', exact: true }).click()
  await expect(buyerLink(ngozi, BUYERS.bola)).toBeVisible()

  // Show archived: none yet, and a way back.
  await ngozi.getByLabel('Show archived').click()
  await expect(ngozi.getByText('No archived buyers.')).toBeVisible()
  await ngozi.getByRole('button', { name: 'Show live buyers' }).click()
  await expect(buyerLink(ngozi, BUYERS.adaeze)).toBeVisible()
  await expectNoSidewaysScroll(ngozi)
})

test('Buyers: the headers sort by name and by since on desktop', async ({ signInAt }, testInfo) => {
  test.skip(isPhone(testInfo), 'phones have cards, not a sortable table')
  const grace = await signInAt('sales')
  await grace.goto('/sales/buyers')
  const first = () => grace.getByRole('table').getByRole('link').first()
  await expect(first()).toHaveText(BUYERS.adaeze)
  await grace.getByRole('button', { name: 'Buyer', exact: true }).click()
  await expect(first()).toHaveText(BUYERS.tunde)
  await expect(grace).toHaveURL(/dir=desc/)
  await grace.getByRole('button', { name: 'Buyer', exact: true }).click()
  await expect(first()).toHaveText(BUYERS.adaeze)
  await expect(grace).toHaveURL(/dir=asc/)
  await grace.getByRole('button', { name: 'Since' }).click()
  await expect(grace).toHaveURL(/sort=since/)
})

test('Buyers: the owner archives from the profile with Undo and restores from the archive list', async ({
  signInAt,
}) => {
  const owner = await signInAt('owner')
  await openBuyer(owner, BUYERS.tunde)
  await owner.getByRole('button', { name: 'More actions' }).click()
  await owner.getByRole('menuitem', { name: 'Archive buyer' }).click()
  await expect(toastOf(owner, `${BUYERS.tunde} archived as a buyer`)).toBeVisible()
  await expect(owner.getByText('Archived buyer')).toBeVisible()
  // No Edit buyer on an archived one.
  await expect(owner.getByRole('button', { name: 'Edit buyer' })).toHaveCount(0)

  // Left to stand: the list drops them, Show archived finds them, and Restore buyer undoes it.
  await owner.goto('/sales/buyers')
  await expect(buyerLink(owner, BUYERS.tunde)).toHaveCount(0)
  await expect(owner.getByText(/8 buyers/)).toBeVisible()
  await owner.getByLabel('Show archived').click()
  await expect(owner).toHaveURL(/archived=true/)
  await expect(buyerLink(owner, BUYERS.tunde)).toBeVisible()
  await expect(buyerLink(owner, BUYERS.adaeze)).toHaveCount(0)
  await buyerLink(owner, BUYERS.tunde).click()
  await owner.getByRole('button', { name: 'Restore buyer' }).click()
  await expect(toastOf(owner, `${BUYERS.tunde} restored as a buyer`)).toBeVisible()
  await expect(owner.getByText('Archived buyer')).toBeHidden()
  await expect(owner.getByRole('button', { name: 'Edit buyer' })).toBeVisible()
})

test('Buyers: archiving takes Add KYC off the profile at once, and the archived list marks the buyer', async ({
  signInAt,
}) => {
  const owner = await signInAt('owner')
  await openBuyer(owner, BUYERS.bola)
  await owner.getByRole('button', { name: 'More actions' }).click()
  await owner.getByRole('menuitem', { name: 'Archive buyer' }).click()
  await expect(toastOf(owner, `${BUYERS.bola} archived as a buyer`)).toBeVisible()
  await expect(owner.getByRole('button', { name: 'Add KYC' })).toHaveCount(0)
  await owner.goto('/sales/buyers?archived=true')
  await expect(owner.getByText(/archived/i).first()).toBeVisible()
})

for (const theme of ['light', 'dark'] as const) {
  test(`Buyers: the list, its toolbar and Add buyer fit and are tappable (${theme})`, async ({
    signInAt,
  }, testInfo) => {
    const grace = await signInAt('sales', theme)
    await grace.goto('/sales/buyers')
    await expectTheme(grace, theme)
    await expect(buyerLink(grace, BUYERS.chidi)).toBeVisible()
    await expectNoSidewaysScroll(grace)
    if (isPhone(testInfo)) {
      await expectTapTarget(visibleButton(grace, 'Add buyer'))
      await expectTapTarget(grace.getByLabel('Where buyers live'))
      await expectTapTarget(grace.getByRole('button', { name: 'Flagged', exact: true }))
      await expectTapTarget(buyerLink(grace, BUYERS.chidi))
    }
    await visibleButton(grace, 'Add buyer').click()
    const sheet = sheetOf(grace, 'Add buyer')
    await expect(sheet).toBeVisible()
    const box = await sheet.boundingBox()
    if (isPhone(testInfo)) expect(box?.width).toBeGreaterThanOrEqual(374)
    await expectNoSidewaysScroll(grace)
  })
}
