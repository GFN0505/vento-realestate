import type { Page } from '@playwright/test'
import {
  decideOnPo,
  expect,
  openPo,
  openPurchases,
  test,
  VICTORIA,
  visible,
} from '../support/procurement'

// J-PRJ-03 (slice 4 PRs 5 and 7): Halima requests cement, Kunle raises the PO from the request,
// Aisha and then Olumide approve it, Download PDF hands over the stored file, then Halima receives
// 1,200 bags and Kunle the other 800: the PO is Received, Budget vs actual shows the spend and the
// BoQ's Used counts it. Dates count from the fixture's `today`, never the clock.

test.setTimeout(180_000)

const PHOTO = new URL('../fixtures/photos/site-gps.jpg', import.meta.url).pathname

async function requestCement(page: Page) {
  await visible(page, 'Request materials').click()
  const sheet = page.getByRole('dialog', { name: 'Request materials' })
  await sheet.getByLabel('Search the BoQ').fill('Block B (2)')
  await sheet.getByRole('button', { name: /^Cement for foundations, Block B \(2\)/ }).click()
  await sheet.getByLabel('Quantity').fill('2000')
  await sheet.getByRole('button', { name: 'Block B', exact: true }).click()
  await sheet.getByLabel('Note (optional)').fill('For the Block B raft pour')
  await expect(sheet.getByText('Estimate at BoQ rates: ₦17,200,000')).toBeVisible()
  await sheet.getByRole('button', { name: 'Send request' }).click()
  await expect(page.getByText('MR-0002 sent to Kunle Ojo').first()).toBeVisible()
}

test('a request becomes a PO with VAT, waits for Finance then the Owner, and downloads as a PDF', async ({
  fixture,
  signIn,
}) => {
  const halima = await signIn('engineer')
  await openPurchases(halima, fixture)
  await requestCement(halima)

  // Kunle's Home queue offers the request; Raise PO opens the form pre-filled from it.
  const kunle = await signIn('pm')
  await kunle.goto('/')
  const row = kunle.getByRole('listitem').filter({ hasText: 'MR-0002 waiting for a PO' })
  await expect(row).toContainText('Needed by')
  await row.getByRole('link', { name: /^Raise PO/ }).click()
  await expect(
    kunle.getByRole('heading', { name: 'New purchase order from MR-0002', level: 1 }),
  ).toBeVisible()
  await kunle.getByRole('button', { name: /^BUA Distributors Ltd/ }).click()
  await expect(kunle.getByText(/^VAT registered/)).toBeVisible()
  // BUA's ₦9,800 quote is ₦1,200 above the BoQ's ₦8,600; the lines and the totals follow.
  const line = kunle.getByRole('listitem', { name: /Cement for foundations, Block B \(2\)/ })
  await expect(line.getByLabel('Rate')).toHaveValue(/9,?800/)
  await expect(line.getByText('₦1,200 above BoQ')).toBeVisible()

  await visible(kunle, 'Send for approval').click()
  const sheet = kunle.getByRole('dialog', { name: 'Send for approval' })
  await sheet.getByLabel('Why?').fill('Raft pour next week')
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  await expect(kunle.getByRole('heading', { name: /^PO-\d{4}$/, level: 1 })).toBeVisible()
  await expect(kunle.getByText('Waiting for approval by Aisha Bello').first()).toBeVisible()
  await expect(
    kunle
      .getByText(/VAT 7\.5%/)
      .locator('visible=true')
      .first(),
  ).toBeVisible()
  await expect(kunle.getByText('₦1,470,000').locator('visible=true').first()).toBeVisible()
  await expect(kunle.getByText('₦21,070,000').locator('visible=true').first()).toBeVisible()
  const reference = ((await kunle.getByRole('heading', { level: 1 }).textContent()) ?? '').trim()
  const poId = kunle.url().split('/purchase-orders/')[1]?.split('?')[0] ?? ''
  const po = { id: poId, reference }

  // Whoever drafted it can't approve it; Aisha, then Olumide can.
  const aisha = await signIn('finance')
  await decideOnPo(aisha, po, 'approve')
  await openPo(aisha, po)
  await expect(aisha.getByText('Waiting for approval by Olumide Bankole').first()).toBeVisible()
  const olumide = await signIn('owner')
  await decideOnPo(olumide, po, 'approve')

  await openPo(kunle, po)
  await expect(kunle.getByText('Approved · awaiting delivery')).toBeVisible()
  const download = kunle.waitForEvent('download')
  await visible(kunle, 'Download PDF').click()
  const file = await download
  expect(file.suggestedFilename()).toBe(`${reference}.pdf`)
  const path = await file.path()
  const { readFileSync } = await import('node:fs')
  expect(readFileSync(path).subarray(0, 5).toString()).toBe('%PDF-')

  // Halima receives 1,200 of the 2,000 bags on her phone; the PO is partly received.
  await halima.goto(`/goods/new?po=${po.id}`)
  await expect(halima.getByText('Ordered 2,000 bags · 2,000 left')).toBeVisible()
  await receive(halima, '1200')
  await expect(halima.getByText('Delivery saved').first()).toBeVisible()
  await expect(halima.getByText('Partly received').first()).toBeVisible()
  await expect(halima.getByRole('button', { name: /^GRN-0003/ })).toContainText(
    '1,200 bags accepted',
  )

  // Kunle's form starts from the 800 left; saving it finishes the PO.
  await kunle.goto(`/goods/new?po=${po.id}`)
  await expect(kunle.getByText('Ordered 2,000 bags · 800 left')).toBeVisible()
  await expect(kunle.getByLabel('Accepted', { exact: true })).toHaveValue('800')
  await receive(kunle, '800')
  await expect(kunle.getByText('Delivery saved').first()).toBeVisible()
  await expect(kunle.getByText('Received', { exact: true }).first()).toBeVisible()
  await expect(kunle.getByRole('button', { name: /^GRN-0004/ })).toContainText('800 bags accepted')
  await expect(kunle.getByRole('link', { name: 'Receive goods' })).toHaveCount(0)

  // Received value moves from committed to actual: the fixture's 150 and 200 bags (₦3,430,000)
  // plus these 2,000 at BUA's ₦9,800 (₦19,600,000); the two open POs still hold ₦5,390,000.
  await kunle.goto(`/projects/${fixture.projects[VICTORIA]}?tab=budget`)
  await expect(
    kunle.getByText('₦5,390,000 committed · ₦23,030,000 actual · ₦436,580,000 left'),
  ).toBeVisible()
  await kunle.goto(
    `/projects/${fixture.projects[VICTORIA]}?tab=boq&q=Cement for foundations, Block B (2)`,
  )
  await expect(kunle.getByText('Used 2,000 of 411 bags · 487%').first()).toBeAttached()
})

/** Saves the delivery form on its quantity with the delivery note photo. */
async function receive(page: Page, quantity: string) {
  await page.getByLabel('Accepted', { exact: true }).fill(quantity)
  await page.getByLabel('Pick photos').setInputFiles(PHOTO)
  await expect(page.getByRole('img', { name: 'Delivery note 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Save delivery', exact: true }).click()
}

test('Halima sees her request on her project, and a typed item is estimated as not in the BoQ', async ({
  fixture,
  signIn,
}) => {
  const halima = await signIn('engineer')
  await openPurchases(halima, fixture)
  await expect(halima.getByText(fixture.request.reference).first()).toBeVisible()
  await visible(halima, 'Request materials').click()
  const sheet = halima.getByRole('dialog', { name: 'Request materials' })
  await sheet.getByRole('button', { name: 'Add item not in the BoQ' }).click()
  await sheet.getByRole('textbox', { name: 'Item' }).fill('Binding wire')
  await sheet.getByLabel('Quantity').fill('5')
  await sheet.getByLabel('Unit', { exact: true }).fill('roll')
  await expect(sheet.getByText('Estimate at BoQ rates: ₦0 + 1 line not in the BoQ')).toBeVisible()
})

test('the new PO form shows VAT at 7.5% and the total with VAT before anything is saved', async ({
  fixture,
  signIn,
}) => {
  const kunle = await signIn('pm')
  await kunle.goto(`/purchase-orders/new?project=${fixture.projects[VICTORIA]}`)
  await kunle.getByRole('button', { name: 'Change vendor from BUA Distributors Ltd' }).waitFor({
    state: 'detached',
  })
  await kunle.getByPlaceholder('Search vendors').fill('BUA')
  await kunle.getByRole('button', { name: /^BUA Distributors Ltd/ }).click()
  await kunle.getByRole('textbox', { name: 'Item' }).fill('Cement 42.5R')
  await kunle.getByRole('textbox', { name: 'Quantity' }).fill('2000')
  await kunle.getByRole('textbox', { name: 'Unit' }).fill('bag')
  await kunle.getByRole('textbox', { name: 'Rate' }).fill('9800')
  await expect(kunle.getByText('Subtotal')).toBeVisible()
  await expect(kunle.getByText('VAT 7.5%')).toBeVisible()
  await expect(kunle.getByText('₦1,470,000')).toBeVisible()
  await expect(kunle.getByText('Added on save')).toHaveCount(0)
  await expect(kunle.getByText('₦21,070,000').first()).toBeVisible()
})
