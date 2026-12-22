import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { api, expect, openPo, type ProcurementFixture, test } from '../support/procurement'
import { runCommand, signInAs } from '../support/sign-in'
import { HAS_BUILD, hasOfflineStart, NEEDS_BUILD } from '../support/site-diary'

// J-PRJ-03, receiving with no signal (slice 4 PR 7, decision 0031): a delivery is saved on the
// phone, survives a reload, and syncs once. Another delivery on the same PO wins the race and the
// queued one is refused with the reason. Needs the production build (the service worker):
// E2E_BUILD=1 after building the web app. Dates count from the fixture's server `today`.

test.skip(!HAS_BUILD, NEEDS_BUILD)
test.setTimeout(240_000)

const PHOTO = new URL('../fixtures/photos/site-gps.jpg', import.meta.url).pathname
const CEMENT = 'Cement for foundations, Block A (1)'

const accepted = (page: Page) => page.getByLabel('Accepted', { exact: true })
const save = (page: Page) => page.getByRole('button', { name: /^Save delivery/ })
/** The top bar's chip: "1 queued" (waiting to sync) or, once refused, "1 not sent" (Review). */
const chip = (page: Page) =>
  page.getByRole('button', { name: /(waiting to sync|not sent\. Review)$/ })

/** Opens the receive form online and waits until the phone could open it with no signal. */
async function openReceiveOnline(page: Page, po: { id: string; reference: string }) {
  await page.goto(`/goods/new?po=${po.id}`)
  await expect(
    page.getByRole('heading', { name: `Receive goods · ${po.reference}`, level: 1 }),
  ).toBeVisible()
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true)
  await expect
    .poll(() =>
      page.evaluate(async () => (await caches.keys()).some((n) => n.startsWith('vento-precache-'))),
    )
    .toBe(true)
  await expect.poll(() => page.evaluate(hasOfflineStart)).toBe(true)
  await expect.poll(() => page.evaluate(goodsSetupKept)).toBe(true)
}

/** The phone holds the open POs for the receive form. */
function goodsSetupKept(): Promise<boolean> {
  return new Promise((resolve) => {
    const open = indexedDB.open('vento-site')
    open.onupgradeneeded = () => open.transaction?.abort()
    open.onerror = () => resolve(false)
    open.onsuccess = () => {
      const db = open.result
      if (!db.objectStoreNames.contains('goodsSetup')) {
        db.close()
        resolve(false)
        return
      }
      const count = db.transaction('goodsSetup').objectStore('goodsSetup').count()
      count.onsuccess = () => {
        db.close()
        resolve(count.result > 0)
      }
      count.onerror = () => resolve(false)
    }
  })
}

async function fillDelivery(page: Page, quantity: string) {
  await accepted(page).fill(quantity)
  await page.getByLabel('Pick photos').setInputFiles(PHOTO)
  await expect(page.getByRole('img', { name: 'Delivery note 1' })).toBeVisible()
}

/** Another person receives on the same PO online, from the PO's page. */
async function receiveOnline(page: Page, po: { id: string; reference: string }, quantity: string) {
  await page.goto(`/goods/new?po=${po.id}`)
  await expect(page.getByRole('heading', { name: `Receive goods · ${po.reference}` })).toBeVisible()
  await fillDelivery(page, quantity)
  await save(page).click()
  await expect(page.getByText('Delivery saved').first()).toBeVisible()
}

const grnTotal = async (page: Page, po: { id: string }) =>
  (
    await api<{ total: number }>(page, 'projects/goods/list', {
      purchaseOrderId: po.id,
      page: 1,
      pageSize: 20,
    })
  ).total

/** Queues a delivery as Halima while the signal is out, and leaves her on the form. */
async function queueOffline(page: Page, po: { id: string; reference: string }, quantity: string) {
  await openReceiveOnline(page, po)
  await page.context().setOffline(true)
  await expect(save(page)).toHaveText('Save delivery (offline)')
  await fillDelivery(page, quantity)
  await save(page).click()
  await expect(page.getByRole('heading', { name: 'Delivery saved on this phone' })).toBeVisible()
  await expect(page.getByText(/It sends when you have signal/)).toBeVisible()
  await expect(chip(page)).toHaveAccessibleName('1 delivery waiting to sync')
}

test('a delivery saved with no signal waits on the phone, survives a reload, then syncs once and shows on the PO', async ({
  fixture,
  signIn,
}) => {
  const po = fixture.pos.approved
  const halima = await signIn('engineer')
  await queueOffline(halima, po, '120')
  await halima.getByRole('button', { name: 'Receive another delivery' }).click()
  await expect(
    halima.getByText('Ordered 300 bags · 180 left · 120 waiting on this phone'),
  ).toBeVisible()
  await expect(accepted(halima)).toHaveValue('180')

  await halima.reload()
  await expect(
    halima.getByRole('heading', { name: `Receive goods · ${po.reference}` }),
  ).toBeVisible()
  await expect(chip(halima)).toHaveAccessibleName('1 delivery waiting to sync')
  await chip(halima).click()
  const sheet = halima.getByRole('dialog', { name: 'Waiting to sync' })
  await expect(sheet.getByText(`Delivery · ${po.reference}`)).toBeVisible()
  await expect(sheet.getByText(/BUA Distributors Ltd · 120 bags Cement/)).toBeVisible()
  await expect(sheet.getByText(/Victoria Gardens Phase 2 · 1 photo · /)).toBeVisible()
  await expect(sheet.getByText('Waiting for signal')).toBeVisible()
  await sheet.getByRole('button', { name: 'Done' }).click()

  await halima.context().setOffline(false)
  await halima.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(halima.getByText('1 delivery synced').first()).toBeVisible({ timeout: 60_000 })
  await expect(chip(halima)).toBeHidden()
  expect(await grnTotal(halima, po)).toBe(1)

  await openPo(halima, po)
  const row = halima.getByRole('button', { name: /^GRN-0003/ })
  await expect(row).toContainText('120 bags accepted')
  await expect(row).toContainText('Saved offline · synced')
  await halima.getByRole('button', { name: /^GRN-0003/ }).click()
  await expect(
    halima.getByRole('dialog', { name: 'GRN-0003' }).getByText(/Saved offline · synced \d\d:\d\d/),
  ).toBeVisible()
})

test('a reply lost on the way back does not make a second delivery', async ({
  fixture,
  signIn,
}) => {
  const po = fixture.pos.approved
  const halima = await signIn('engineer')
  await queueOffline(halima, po, '100')
  const context = halima.context()
  let lost = 0
  await context.route('**/rpc/projects/goods/receive*', async (route) => {
    const sent = await route.fetch()
    if (lost === 0) {
      lost += 1
      // The server kept it but the phone never heard: the retry carries the same clientId.
      await route.abort('connectionreset')
      return
    }
    await route.fulfill({ response: sent })
  })
  await context.setOffline(false)
  await halima.evaluate(() => window.dispatchEvent(new Event('online')))

  await expect(chip(halima)).toBeHidden({ timeout: 90_000 })
  expect(lost).toBe(1)
  expect(await grnTotal(halima, po)).toBe(1)
})

test('when someone else received the rest first the queued delivery is refused, and can be removed from the phone', async ({
  fixture,
  signIn,
}) => {
  const po = fixture.pos.approved
  const halima = await signIn('engineer')
  await queueOffline(halima, po, '300')

  const kunle = await signIn('pm')
  await receiveOnline(kunle, po, '300')

  await halima.context().setOffline(false)
  await halima.evaluate(() => window.dispatchEvent(new Event('online')))
  await chip(halima).click()
  const sheet = halima.getByRole('dialog', { name: 'Waiting to sync' })
  const row = sheet.getByRole('listitem').filter({ hasText: `Delivery · ${po.reference}` })
  await expect(
    row.getByText(
      new RegExp(`Only 0 bags are left on ${po.reference} for ${CEMENT.replace(/[()]/g, '\\$&')}`),
    ),
  ).toBeVisible({ timeout: 60_000 })
  await expect(row.getByRole('button', { name: 'Edit and send again' })).toBeVisible()
  await expect(row.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  // The queue sheet with a refused delivery in it has no serious accessibility violations.
  const { violations } = await new AxeBuilder({ page: halima }).analyze()
  expect(
    violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
  ).toEqual([])

  await row.getByRole('button', { name: 'Remove from this phone' }).click()
  const confirm = halima.getByRole('alertdialog', { name: 'Remove this delivery?' })
  await expect(confirm).toBeVisible()
  // Escape closes only the confirm: the queue sheet stays open under it.
  await halima.keyboard.press('Escape')
  await expect(confirm).toBeHidden()
  await expect(sheet).toBeVisible()
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: 'Remove from this phone' }).click()
  await halima
    .getByRole('alertdialog', { name: 'Remove this delivery?' })
    .getByRole('button', { name: 'Remove delivery' })
    .click()
  await expect(chip(halima)).toBeHidden()
  expect(await grnTotal(halima, po)).toBe(1)
})

test('Edit and send again reopens a refused delivery with its values and photo, and sending what is left works', async ({
  fixture,
  signIn,
}) => {
  const po = fixture.pos.approved
  const halima = await signIn('engineer')
  await queueOffline(halima, po, '300')

  const kunle = await signIn('pm')
  await receiveOnline(kunle, po, '250')

  await halima.context().setOffline(false)
  await halima.evaluate(() => window.dispatchEvent(new Event('online')))
  await chip(halima).click()
  const sheet = halima.getByRole('dialog', { name: 'Waiting to sync' })
  const row = sheet.getByRole('listitem').filter({ hasText: `Delivery · ${po.reference}` })
  await expect(row.getByText(/Only 50 bags are left on /)).toBeVisible({ timeout: 60_000 })
  await row.getByRole('button', { name: 'Edit and send again' }).click()

  await expect(halima).toHaveURL(new RegExp(`/goods/new\\?po=${po.id}&from=`))
  await expect(halima.getByText("This delivery wasn't sent.")).toBeVisible()
  await expect(accepted(halima)).toHaveValue('300')
  await expect(halima.getByRole('img', { name: 'Delivery note 1' })).toBeVisible()
  await save(halima).click()
  await expect(halima.getByText(/Only 50 bags are left on /).first()).toBeVisible()

  await accepted(halima).fill('50')
  await save(halima).click()
  await expect(halima.getByText('Delivery saved').first()).toBeVisible({ timeout: 60_000 })
  await expect(chip(halima)).toBeHidden()
  expect(await grnTotal(halima, po)).toBe(2)
})

test('Edit and send again on a PO received in full says so, and removes the delivery from the phone', async ({
  fixture,
  signIn,
}) => {
  const po = fixture.pos.approved
  const halima = await signIn('engineer')
  await queueOffline(halima, po, '300')

  const kunle = await signIn('pm')
  await receiveOnline(kunle, po, '300')

  await halima.context().setOffline(false)
  await halima.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(chip(halima)).toHaveAccessibleName('1 delivery not sent. Review', {
    timeout: 60_000,
  })
  await chip(halima).click()
  const sheet = halima.getByRole('dialog', { name: 'Waiting to sync' })
  await sheet.getByRole('button', { name: 'Edit and send again' }).click()

  await expect(
    halima.getByRole('heading', { name: `Receive goods · ${po.reference}`, level: 1 }),
  ).toBeVisible()
  await expect(
    halima.getByText(`${po.reference} has been fully received, so this delivery can't be saved.`),
  ).toBeVisible()
  await expect(halima.getByText(/BUA Distributors Ltd · 300 bags Cement/)).toBeVisible()
  await expect(halima.getByRole('button', { name: /^Save delivery/ })).toHaveCount(0)
  await expect(halima.getByRole('link', { name: `Back to ${po.reference}` })).toBeVisible()
  await halima.getByRole('button', { name: 'Remove from this phone' }).click()
  await halima
    .getByRole('alertdialog', { name: 'Remove this delivery?' })
    .getByRole('button', { name: 'Remove delivery' })
    .click()
  await expect(halima.getByRole('heading', { name: po.reference, level: 1 })).toBeVisible()
  await expect(chip(halima)).toBeHidden()
  expect(await grnTotal(halima, po)).toBe(1)
})

test('another person signing in on the same phone sees nothing queued, and her delivery stays on the phone', async ({
  fixture,
  signIn,
}) => {
  const po = fixture.pos.approved
  const halima = await signIn('engineer')
  await openReceiveOnline(halima, po)
  // Online but the server can't be reached for saving, so the delivery stays queued.
  await halima
    .context()
    .route('**/rpc/projects/goods/receive*', (route) => route.abort('connectionreset'))
  await fillDelivery(halima, '100')
  await save(halima).click()
  await expect(chip(halima)).toHaveAccessibleName('1 delivery waiting to sync')

  await runCommand(halima, 'Sign out')
  const warning = halima.getByRole('alertdialog', { name: "1 delivery hasn't synced" })
  await expect(warning).toBeVisible()
  await warning.getByRole('button', { name: 'Sign out anyway' }).click()
  await expect(halima).toHaveURL(/\/sign-in/)

  await signInAs(halima, kunleOf(fixture), fixture.password)
  await halima.goto(`/goods/new?po=${po.id}`)
  await expect(
    halima.getByRole('heading', { name: `Receive goods · ${po.reference}` }),
  ).toBeVisible()
  await expect(chip(halima)).toHaveCount(0)
  await expect(halima.getByText('Ordered 300 bags · 300 left', { exact: true })).toBeVisible()

  // Her delivery is still on the phone, kept for her, while he is signed in.
  expect(await halima.evaluate(heldEntries)).toBe(1)
})

/** How many entries the phone's outbox holds, whoever's they are. */
function heldEntries(): Promise<number> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('vento-site')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const count = open.result.transaction('entries').objectStore('entries').count()
      count.onsuccess = () => resolve(count.result)
    }
  })
}

function kunleOf(fixture: ProcurementFixture) {
  return fixture.members.pm
}
