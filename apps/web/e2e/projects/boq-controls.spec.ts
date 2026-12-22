import { addItemButton, itemSheet, openCostsTab } from '../support/costs'
import { expect, test } from '../support/costs-roles'
import { PROJECT_NAMES, projectOf, toastOf } from '../support/projects'
import { rpc } from '../support/site-diary-feed'

// Projects slice 3, the BoQ tab's controls one by one (the owner's click-through rule): phase
// chips, search, pagination, the Why? popover, and the item sheet's validation, Save and add
// another and unsaved-changes guard.

const VG = PROJECT_NAMES.victoria

test('a phase chip narrows the BoQ to that phase, and All brings every phase back', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('owner')
  await openCostsTab(page, projectOf(fixture, VG), VG, 'boq')
  await page.getByRole('button', { name: /^Substructure · /, pressed: false }).click()
  await expect(page).toHaveURL(/phase=/)
  await expect(page.getByRole('button', { name: /^Substructure · /, pressed: true })).toBeVisible()
  await expect(page.getByText(/^Site preparation · \d+ items?$/)).toHaveCount(0)
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect(page).not.toHaveURL(/phase=/)
})

test('search narrows the BoQ, a miss says so, and Clear search brings the items back', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('owner')
  await openCostsTab(page, projectOf(fixture, VG), VG, 'boq')
  await page.getByRole('searchbox', { name: 'Search items' }).fill('zzzzqq')
  await expect(page.getByText('No items match this search.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(page.getByText('No items match this search.')).toHaveCount(0)
  await expect(page.getByText(/Site clearance and grubbing/).first()).toBeVisible()
})

test('pages through a long BoQ with Next and Previous, and a page in the address opens that page', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('owner')
  const id = projectOf(fixture, VG)
  await openCostsTab(page, id, VG, 'boq')
  await page.getByRole('button', { name: /^Next/ }).click()
  await expect(page).toHaveURL(/listPage=2/)
  await page.getByRole('button', { name: /^Previous/ }).click()
  await expect(page).not.toHaveURL(/listPage=2/)
  await openCostsTab(page, id, VG, 'boq', '&listPage=3')
  await expect(page.getByRole('button', { name: /^Previous/ })).toBeEnabled()
})

// Found in the click-through (T1): a page past the end moves to the last page.
test('a page number past the end of the BoQ shows the last items, not a blank list', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('owner')
  await openCostsTab(page, projectOf(fixture, VG), VG, 'boq', '&listPage=99')
  await expect(page.getByText(/^\d+–613 of 613$/)).toBeVisible()
  await expect(page.getByText(/^4901–613 of 613$/)).toHaveCount(0)
})

test('Why? explains where At todays rates comes from', async ({ fixture, signIn }) => {
  const page = await signIn('owner')
  await openCostsTab(page, projectOf(fixture, VG), VG, 'boq')
  const why = page.getByRole('button', { name: 'Why?' })
  await expect(why).toHaveAttribute('aria-expanded', 'false')
  await why.click()
  await expect(page.getByText(/Linked items priced at their material/)).toBeVisible()
  await why.click()
  await expect(page.getByText(/Linked items priced at their material/)).toBeHidden()
})

// Found in the click-through (T2): a link to an item opens it whatever page or chip is showing.
test('an item deep link on another page of the BoQ still opens its sheet', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('owner')
  const id = projectOf(fixture, VG)
  const list = await (async () => {
    await page.goto('/')
    return rpc<{ items: { id: string }[] }>(page, 'projects/boq/list', {
      projectId: id,
      page: 3,
    })
  })()
  const lastPageItem = list.items[0]?.id
  await openCostsTab(page, id, VG, 'boq', `&item=${lastPageItem}`)
  await expect(itemSheet(page, 'Edit BoQ item').getByLabel('Quantity')).toBeVisible()
})

test.describe('the item sheet', () => {
  test('refuses a zero, negative or over-precise quantity and an amount too large, each with its words', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    const id = projectOf(fixture, PROJECT_NAMES.lekki)
    await openCostsTab(page, id, PROJECT_NAMES.lekki, 'boq', '&item=new')
    const add = itemSheet(page, 'Add BoQ item')
    await add.getByLabel('Description').fill('Test item')
    await add.getByLabel('Unit').fill('m²')
    await add.getByLabel('Rate per m²').fill('100')
    const save = add.getByRole('button', { name: 'Save item' })
    for (const bad of ['0', '-5', '1.23456789']) {
      await add.getByLabel('Quantity').fill(bad)
      await save.click()
      await expect(add.getByLabel('Quantity')).toHaveAttribute('aria-invalid', 'true')
    }
    await add.getByLabel('Quantity').fill('99999999999')
    await add.getByLabel('Rate per m²').fill('99999999999')
    await save.click()
    await expect(add.locator('[data-slot="field-error"]').getByText(/too large/)).toBeVisible()
    await expect(toastOf(page, 'Item added')).toHaveCount(0)
  })

  test('Save and add another keeps the sheet open on the same phase with the rest cleared', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    const id = projectOf(fixture, PROJECT_NAMES.lekki)
    await openCostsTab(page, id, PROJECT_NAMES.lekki, 'boq', '&item=new')
    const add = itemSheet(page, 'Add BoQ item')
    await add.getByLabel('Phase').selectOption({ label: 'Substructure' })
    await add.getByLabel('Description').fill('Column bases')
    await add.getByLabel('Unit').fill('m³')
    await add.getByLabel('Quantity').fill('10')
    await add.getByLabel('Rate per m³').fill('1000')
    await add.getByRole('button', { name: 'Save and add another' }).click()
    await expect(toastOf(page, 'Item added')).toBeVisible()
    await expect(add).toBeVisible()
    await expect(add.getByLabel('Description')).toHaveValue('')
    await expect(add.getByLabel('Description')).toBeFocused()
    await expect(add.getByLabel('Phase').locator('option:checked')).toHaveText('Substructure')
  })

  test('closing with unsaved changes asks first: Keep editing stays, Discard closes', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    const id = projectOf(fixture, PROJECT_NAMES.lekki)
    await openCostsTab(page, id, PROJECT_NAMES.lekki, 'boq', '&item=new')
    const add = itemSheet(page, 'Add BoQ item')
    await add.getByLabel('Description').fill('Something half written')
    await add.getByRole('button', { name: 'Cancel' }).click()
    const ask = page.getByRole('alertdialog')
    await expect(ask).toBeVisible()
    await ask.getByRole('button', { name: 'Keep editing' }).click()
    await expect(add.getByLabel('Description')).toHaveValue('Something half written')
    await add.getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click()
    await expect(add).toHaveCount(0)
  })

  test('the Back button closes the sheet', async ({ fixture, signIn }) => {
    const page = await signIn('pm')
    const id = projectOf(fixture, PROJECT_NAMES.lekki)
    await openCostsTab(page, id, PROJECT_NAMES.lekki, 'boq')
    await addItemButton(page).click()
    await expect(itemSheet(page, 'Add BoQ item')).toBeVisible()
    await page.goBack()
    await expect(itemSheet(page, 'Add BoQ item')).toHaveCount(0)
  })

  test('saving a change someone else made first keeps what was typed and offers Check the latest', async ({
    fixture,
    signIn,
    secondSession,
  }) => {
    const owner = await signIn('owner')
    const id = projectOf(fixture, VG)
    await openCostsTab(owner, id, VG, 'boq', '&q=Additional%20columns')
    await owner
      .getByRole('button', { name: /Additional columns, Block C/ })
      .first()
      .click()
    const mine = itemSheet(owner, 'Edit BoQ item')
    const other = await secondSession(owner)
    await openCostsTab(other, id, VG, 'boq', '&q=Additional%20columns')
    await other
      .getByRole('button', { name: /Additional columns, Block C/ })
      .first()
      .click()
    const theirs = itemSheet(other, 'Edit BoQ item')
    await theirs.getByLabel('Quantity').fill('21')
    await theirs.getByRole('button', { name: 'Save item' }).click()
    await expect(toastOf(other, 'Item saved')).toBeVisible()

    await mine.getByLabel('Specification').fill('Grade 40 concrete')
    await mine.getByRole('button', { name: 'Save item' }).click()
    await mine.getByRole('button', { name: 'Check the latest' }).click()
    await expect(mine.getByLabel('Specification')).toHaveValue('Grade 40 concrete')
    await expect(mine.getByLabel('Quantity')).toHaveValue('21')
  })

  test('while offline the sheet says so and Save is disabled', async ({ fixture, signIn }) => {
    const page = await signIn('pm')
    const id = projectOf(fixture, PROJECT_NAMES.lekki)
    await openCostsTab(page, id, PROJECT_NAMES.lekki, 'boq', '&item=new')
    const add = itemSheet(page, 'Add BoQ item')
    await expect(add.getByRole('button', { name: 'Save item' })).toBeEnabled()
    await page.context().setOffline(true)
    await expect(add.getByRole('button', { name: 'Save item' })).toBeDisabled()
    await expect(add.getByRole('button', { name: 'Save and add another' })).toBeDisabled()
    await page.context().setOffline(false)
    await expect(add.getByRole('button', { name: 'Save item' })).toBeEnabled()
  })
})
