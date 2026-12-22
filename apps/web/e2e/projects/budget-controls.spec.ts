import type { Locator, Page } from '@playwright/test'
import { SAMPLE_CSV } from '../support/boq-import'
import { importJob, itemRows } from '../support/boq-import-api'
import { button, toPreview } from '../support/boq-import-flow'
import { itemSheet, openCostsTab } from '../support/costs'
import { setRole } from '../support/fixtures'
import { expect, PROJECT_NAMES, projectOf, test, toastOf } from '../support/projects'
import { rpc } from '../support/site-diary-feed'

// Projects & site slice 4 PR 1, budget controls (decision 0038). Victoria Gardens Phase 2's
// original budget is kept (₦3,050,000,000, now ₦3,100,000,000) and the default rule says any
// amount waits for an Owner or Admin. Kunle (project manager) changes the BoQ: money moves wait
// for Olumide, the only owner, while wording saves at once. Olumide's own changes go ahead (there
// is nobody else to approve them) and only he can supersede the original budget, with a reason.

const VG = PROJECT_NAMES.victoria
const CEMENT = /^Cement for columns and blockwork, Block A \(1\)/
const SENT = 'Sent to Olumide Bankole for approval'

const sendSheet = (page: Page) => page.getByRole('dialog', { name: 'Send for approval' })

/** The table's description button on a desktop, the whole card on a phone. */
const itemButton = (page: Page, name: RegExp) => page.getByRole('button', { name }).first()

/** Fills Why? and sends, from the shared Send for approval sheet. */
async function sendWith(sheet: Locator, why: string) {
  await sheet.getByLabel('Why?').fill(why)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
}

/** The request id behind a See the request link. */
async function requestIdOf(link: Locator): Promise<string> {
  const href = (await link.getAttribute('href')) ?? ''
  const id = new URL(href, 'http://x').searchParams.get('id')
  if (!id) throw new Error(`No request in ${href}`)
  return id
}

test('a rate change waits for the owner with Why?, freezes the item, and Cancel request puts it back', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const id = projectOf(fixture, VG)
  await openCostsTab(page, id, VG, 'boq', '&q=Cement%20for%20columns')
  await itemButton(page, CEMENT).click()
  const edit = itemSheet(page, 'Edit BoQ item')
  await edit.getByLabel('Rate per bag').fill('9800')
  await edit.getByRole('button', { name: 'Save item' }).click()

  const send = sendSheet(page)
  await expect(
    send.getByText("This project's original budget is kept, so this change needs approval."),
  ).toBeVisible()
  await expect(send.getByText('Rate ₦8,600 → ₦9,800')).toBeVisible()
  await expect(send.getByText(/^Needs approval by Owner or Admin/)).toBeVisible()
  await send.getByRole('button', { name: 'Send for approval' }).click()
  await expect(send.getByText('Tell the approver why.')).toBeVisible()
  await sendWith(send, 'BUA raised cement to ₦9,800 a bag')

  await expect(toastOf(page, SENT)).toBeVisible()
  await expect(edit).toBeHidden()
  await expect(
    page.getByText('Change waiting for approval by Olumide Bankole').first(),
  ).toBeVisible()
  await expect(page.getByText('₦3,100,000,000 · ', { exact: false }).first()).toBeVisible()

  await itemButton(page, CEMENT).click()
  await expect(edit.getByLabel('Rate per bag')).toBeDisabled()
  await expect(edit.getByRole('button', { name: 'Save item' })).toBeDisabled()
  await expect(edit.getByRole('button', { name: 'Remove item' })).toBeDisabled()
  await edit.getByRole('button', { name: 'Cancel request' }).click()
  await expect(toastOf(page, 'Request cancelled')).toBeVisible()
  await expect(edit.getByLabel('Rate per bag')).toBeEnabled()
  await expect(edit.getByText('Change waiting for approval by Olumide Bankole')).toHaveCount(0)
})

test('a wording-only edit saves at once, with no approval', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await openCostsTab(page, projectOf(fixture, VG), VG, 'boq', '&q=Cement%20for%20columns')
  await itemButton(page, CEMENT).click()
  const edit = itemSheet(page, 'Edit BoQ item')
  await edit.getByLabel('Specification').fill('Dangote 42.5R, 50 kg, delivered to Block C')
  await edit.getByRole('button', { name: 'Save item' }).click()

  await expect(toastOf(page, 'Item saved')).toBeVisible()
  await expect(sendSheet(page)).toHaveCount(0)
  await expect(page.getByText('Change waiting for approval by Olumide Bankole')).toHaveCount(0)
})

test('an added item waits in the pending strip until the owner approves it from Approvals', async ({
  fixture,
  signIn,
}) => {
  test.setTimeout(90_000) // two people sign in, both with a second step
  const kunle = await signIn('pm')
  const id = projectOf(fixture, VG)
  await openCostsTab(kunle, id, VG, 'boq', '&item=new')
  const add = itemSheet(kunle, 'Add BoQ item')
  await add.getByLabel('Phase').selectOption({ label: 'Superstructure' })
  await add.getByLabel('Description').fill('Lift shaft walls, Block C')
  await add.getByLabel('Unit').fill('m³')
  await add.getByLabel('Quantity').fill('40')
  await add.getByLabel('Rate per m³').fill('250000')
  await add.getByRole('button', { name: 'Save item' }).click()
  const send = sendSheet(kunle)
  await expect(send.getByText('Superstructure · 40 m³ × ₦250,000 = ₦10,000,000')).toBeVisible()
  await sendWith(send, 'The structural engineer added the lift core')
  await expect(toastOf(kunle, SENT)).toBeVisible()

  const strip = kunle.getByRole('region', { name: '1 change waiting for approval' })
  await expect(strip).toContainText('Add Lift shaft walls, Block C · +₦10,000,000')
  await expect(strip).toContainText('With Olumide Bankole')
  const requestId = await requestIdOf(strip.getByRole('link', { name: 'See the request' }))

  const olumide = await signIn('owner')
  await olumide.goto(`/approvals?id=${requestId}`)
  await olumide.getByRole('button', { name: 'Approve and add the item' }).click()
  await expect(olumide.getByText('Approved', { exact: true }).first()).toBeVisible()

  await openCostsTab(kunle, id, VG, 'boq', '&q=Lift%20shaft')
  await expect(itemButton(kunle, /^Lift shaft walls, Block C/)).toBeVisible()
  await expect(kunle.getByRole('region', { name: /waiting for approval$/ })).toHaveCount(0)
})

test('removing an item waits too, and the row says so', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await openCostsTab(page, projectOf(fixture, VG), VG, 'boq', '&q=Additional%20columns')
  await itemButton(page, /^Additional columns, Block C/).click()
  const edit = itemSheet(page, 'Edit BoQ item')
  await edit.getByRole('button', { name: 'Remove item' }).click()

  const send = sendSheet(page)
  await expect(send.getByText('Remove Additional columns, Block C')).toBeVisible()
  await sendWith(send, 'Block C columns are now in the frame bill')
  await expect(toastOf(page, SENT)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await expect(
    page.getByText('Removal waiting for approval by Olumide Bankole').first(),
  ).toBeVisible()
  await expect(itemButton(page, /^Additional columns, Block C/)).toBeVisible()
})

test('an import waits for approval as one request, and Cancel request makes it the importer’s again', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await toPreview(page, projectOf(fixture, VG), 'qs-rev4.csv', SAMPLE_CSV)
  await button(page, 'Continue to import').click()

  await expect(
    page.getByText("This project's original budget is kept, so this import needs approval first.", {
      exact: false,
    }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Send for approval' }).click()
  const send = sendSheet(page)
  await expect(send.getByText(new RegExp(`^Import \\d+ items? into ${VG}$`))).toBeVisible()
  await sendWith(send, "The QS's bill 4 for external works")

  await expect(toastOf(page, SENT)).toBeVisible()
  await expect(page).toHaveURL(/step=summary/)
  await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible()
  await expect(page.getByText('With Olumide Bankole')).toBeVisible()
  await expect(page.getByText(/^Nothing has been added to the BoQ yet\./)).toBeVisible()
  // What was sent, not the job's 0 items before it's imported.
  await expect(page.getByText('Items to add')).toBeVisible()
  await expect(page.getByText('0 items')).toHaveCount(0)

  await page.getByRole('button', { name: 'Cancel request' }).click()
  await expect(toastOf(page, 'Request cancelled')).toBeVisible()
  // Who ended the request, then where the import stands, each in its own line.
  await expect(page.getByText(/^You cancelled the request\.$/)).toBeVisible()
  await expect(page.getByText(/^This import isn't finished\./)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Continue the import' })).toBeVisible()
})

test('the owner reads a waiting import’s rows, read-only, from its approval', async ({
  fixture,
  signIn,
}) => {
  test.setTimeout(90_000) // two people sign in, both with a second step
  const kunle = await signIn('pm')
  const id = projectOf(fixture, VG)
  await toPreview(kunle, id, 'qs-rev5.csv', SAMPLE_CSV)
  await button(kunle, 'Continue to import').click()
  await kunle.getByRole('button', { name: 'Send for approval' }).click()
  await sendWith(sendSheet(kunle), "The QS's bill 5 for landscaping")
  await expect(toastOf(kunle, SENT)).toBeVisible()
  const requestId = await requestIdOf(kunle.getByRole('link', { name: 'See the request' }).first())

  const olumide = await signIn('owner')
  await olumide.goto(`/approvals?id=${requestId}`)
  const changes = olumide.getByRole('table', { name: 'What changes' }).first()
  await expect(changes.getByRole('rowheader', { name: 'Items' })).toBeVisible()
  await expect(changes.getByRole('columnheader', { name: 'Before' })).toHaveCount(0)
  await olumide.getByRole('link', { name: 'See the rows →' }).first().click()

  await expect(olumide).toHaveURL(
    new RegExp(`/projects/${id}/import-boq\\?(?=.*review=${requestId})(?=.*job=[0-9a-f-]{36})`),
  )
  await expect(olumide.getByRole('heading', { name: 'Rows waiting for approval' })).toBeVisible()
  await expect(olumide.getByRole('textbox')).toHaveCount(0)
  await olumide.getByRole('link', { name: 'Back to the request' }).click()
  await expect(olumide).toHaveURL(new RegExp(`/approvals\\?id=${requestId}`))
})

test('Undo of an import asks Why? and waits for approval; the items stay meanwhile', async ({
  fixture,
  signIn,
}) => {
  const id = projectOf(fixture, VG)
  const olumide = await signIn('owner')
  await olumide.goto('/')
  // The only owner's own import goes ahead: nobody else can approve it.
  await importJob(olumide, id, 'external-works.csv', itemRows(2))

  const kunle = await signIn('pm')
  await openCostsTab(kunle, id, VG, 'boq', '&imports=1')
  const history = kunle.getByRole('dialog', { name: 'Import history' })
  await history.getByRole('button', { name: 'Undo', exact: true }).click()
  const send = sendSheet(kunle)
  await expect(send.getByText('Undo import of external-works.csv')).toBeVisible()
  await expect(send.getByText(/^Removes 2 items/)).toBeVisible()
  await sendWith(send, 'Imported into the wrong project')

  await expect(toastOf(kunle, SENT)).toBeVisible()
  await expect(history.getByText('Undo waiting for approval by Olumide Bankole')).toBeVisible()
  await expect(history.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0)
  await expect(
    history.getByRole('button', { name: 'Cancel request for external-works.csv' }),
  ).toBeVisible()
})

test.describe('Supersede original budget', () => {
  test('the owner supersedes with a reason; a BoQ that moved meanwhile shows its new figure first', async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('owner')
    const id = projectOf(fixture, VG)
    await openCostsTab(page, id, VG, 'budget')
    await page.getByRole('button', { name: 'More original budget actions' }).click()
    await page.getByRole('menuitem', { name: 'Supersede original budget' }).click()
    await expect(page).toHaveURL(/supersede=(1|true)/)

    // One dialog throughout: its title is the figure it would keep.
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toHaveAccessibleName('Make ₦3,100,000,000 the original budget?')
    await expect(dialog).toContainText('The current original budget stays in the history.')
    const why = dialog.getByLabel('Why is it changing?')
    await why.fill('Too short')
    await dialog.getByRole('button', { name: 'Supersede original budget' }).click()
    await expect(dialog.getByText(/^Say why in at least 10 characters/)).toBeVisible()

    // Someone adds to the BoQ while the dialog is open.
    const list = await rpc<{ summary: { phases: { phaseId: string }[] } }>(
      page,
      'projects/boq/list',
      { projectId: id, page: 1 },
    )
    await rpc(page, 'projects/boq/addItem', {
      projectId: id,
      phaseId: list.summary.phases[0]?.phaseId,
      description: 'Kerbs to the estate road',
      unit: 'm',
      quantity: '10',
      rate: '10000',
    })
    await why.fill("The bank signed the QS's revised BoQ")
    await dialog.getByRole('button', { name: 'Supersede original budget' }).click()
    await expect(dialog.getByText(/^The BoQ changed while this was open\./)).toBeVisible()
    await expect(dialog).toHaveAccessibleName('Make ₦3,100,100,000 the original budget?')
    await expect(why).toHaveValue("The bank signed the QS's revised BoQ")
    await dialog.getByRole('button', { name: 'Supersede original budget' }).click()

    await expect(toastOf(page, 'Original budget superseded')).toBeVisible()
    await expect(page).not.toHaveURL(/supersede=/)
    const history = page.getByRole('region', { name: 'Original budget' })
    await expect(history.getByRole('listitem').first()).toContainText('v2 · ₦3,100,100,000')
    await expect(history.getByRole('listitem').first()).toContainText(
      /Superseded .* by Olumide Bankole · “The bank signed the QS's revised BoQ”/,
    )
    await expect(history.getByRole('listitem').nth(1)).toContainText('v1 · ₦3,050,000,000')
    await expect(page.getByText(/Revised from/)).toHaveCount(0)
  })

  test('is not offered to a project manager or an admin', async ({ fixture, signIn }) => {
    const id = projectOf(fixture, VG)
    const kunle = await signIn('pm')
    await openCostsTab(kunle, id, VG, 'budget')
    await expect(kunle.getByText(/Revised from ₦3,050,000,000/)).toBeVisible()
    await expect(kunle.getByRole('button', { name: 'More original budget actions' })).toHaveCount(0)
    await kunle.goto(`/projects/${id}?tab=budget&supersede=1`)
    await expect(kunle.getByRole('alertdialog')).toHaveCount(0)

    setRole(fixture.members.finance.email, 'admin')
    const admin = await signIn('finance')
    await openCostsTab(admin, id, VG, 'budget')
    await expect(admin.getByText(/Revised from ₦3,050,000,000/)).toBeVisible()
    await expect(admin.getByRole('button', { name: 'More original budget actions' })).toHaveCount(0)
  })
})
