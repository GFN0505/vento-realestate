import type { Page } from '@playwright/test'
import { BUYERS, ID_PHOTO, openBuyer, palette, sheetOf, toastOf } from '../support/buyers'
import { expect, test } from '../support/buyers-click'
import { notAskRow } from '../support/not-ask-row'

// Decision 0041: after an ID number is saved, only its last four are ever shown. This walks the
// buyer, Contacts and KYC screens after saving a NIN and a passport, and looks for the whole
// number in the DOM (inputs included), every network response, local and session storage,
// IndexedDB, cookies, the address and the console. The request that saves it is the one place it
// is allowed to travel, so listening starts after it is sent and its own response is checked too.

test.setTimeout(240_000)
// A click that can't land (covered, off screen) fails in 20 seconds with its reason, not at the end.
test.use({ actionTimeout: 20_000 })

const NIN = '00031415926'
const PASSPORT = 'X00554433'

type Watch = {
  responses: { url: string; body: string }[]
  console: string[]
  settle: () => Promise<void>
}

function watch(page: Page): Watch {
  const pending: Promise<void>[] = []
  const w: Watch = {
    responses: [],
    console: [],
    settle: async () => void (await Promise.all(pending)),
  }
  page.on('response', (response) => {
    pending.push(
      response
        .text()
        .then((body) => void w.responses.push({ url: response.url(), body }))
        .catch(() => undefined),
    )
  })
  page.on('console', (message) => w.console.push(message.text()))
  page.on('pageerror', (error) => w.console.push(String(error)))
  return w
}

/** Everything the page itself holds that a person or a script could read. */
async function pageState(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const parts: string[] = [location.href, document.title, document.documentElement.outerHTML]
    for (const el of document.querySelectorAll('input, textarea, select, output')) {
      parts.push((el as HTMLInputElement).value ?? '', el.textContent ?? '')
    }
    parts.push(JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }))
    parts.push(document.cookie)
    const dbs = (await indexedDB.databases?.()) ?? []
    for (const info of dbs) {
      if (!info.name) continue
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(info.name as string)
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((resolve) => {
          const all = db.transaction(store).objectStore(store).getAll()
          all.onsuccess = () => resolve(all.result)
          all.onerror = () => resolve([])
        })
        parts.push(JSON.stringify(rows))
      }
      db.close()
    }
    parts.push(...(await caches.keys()))
    return parts.join('\n')
  })
}

const digits = (s: string) => s.replace(/[^0-9A-Za-z]/g, '')

async function expectNowhere(page: Page, w: Watch, secret: string, where: string) {
  await w.settle()
  expect(digits(await pageState(page)), `${where}: the page holds the number`).not.toContain(secret)
  for (const r of w.responses)
    expect(digits(r.body), `${where}: ${r.url} returned the number`).not.toContain(secret)
  for (const line of w.console)
    expect(digits(line), `${where}: the console has it`).not.toContain(secret)
}

test('A saved NIN is nowhere in the browser: DOM, inputs, responses, storage, console', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await openBuyer(grace, BUYERS.bola)
  const w = watch(grace)

  await grace.getByRole('button', { name: 'Add KYC' }).click()
  const sheet = sheetOf(grace, 'Add KYC')
  await sheet.getByRole('group', { name: 'ID type' }).getByText('NIN', { exact: true }).click()
  await sheet.getByLabel('ID number').fill(NIN)
  await sheet.getByLabel('ID number').blur()
  // Typed but not yet saved: the number may be in the box and nowhere else.
  await w.settle()
  expect(
    digits(JSON.stringify({ ...(await grace.evaluate(() => ({ ...localStorage }))) })),
  ).not.toContain(NIN)
  expect(digits(JSON.stringify(await grace.evaluate(() => ({ ...sessionStorage }))))).not.toContain(
    NIN,
  )

  await sheet.getByLabel('Choose file').setInputFiles(ID_PHOTO)
  await sheet.getByLabel('Residential address').fill('9 Marina Road, Apapa')
  await sheet.getByLabel('Occupation').fill('Trader')
  await sheet.getByLabel(/^Source of funds/).selectOption('business')
  await sheet
    .getByRole('group', { name: /in public office/ })
    .getByText('No', { exact: true })
    .click()
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(toastOf(grace, 'KYC saved · ready to verify')).toBeVisible()
  await expect(grace.getByText('NIN •••••5926')).toBeVisible()
  await expectNowhere(grace, w, NIN, 'after saving')

  // Reload, the sheet, the replace box, the list, Contacts, ⌘K, the activity.
  await grace.reload()
  await expect(grace.getByText('NIN •••••5926')).toBeVisible()
  await expectNowhere(grace, w, NIN, 'after a reload')
  await grace.getByRole('button', { name: 'Edit KYC' }).click()
  await expect(sheetOf(grace, 'Edit KYC').getByText('•••••5926')).toBeVisible()
  await expectNowhere(grace, w, NIN, 'in the Edit KYC sheet')
  await grace.getByRole('button', { name: 'Replace number' }).click()
  await expect(grace.getByLabel('ID number')).toHaveValue('')
  await expectNowhere(grace, w, NIN, 'with Replace number open')
  await grace.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheetOf(grace, 'Edit KYC')).toBeHidden()

  for (const path of ['/sales/buyers', '/contacts', '/sales/buyers?q=Bola']) {
    await grace.goto(path)
    await expect(grace.getByRole('main')).toBeVisible()
    await expectNowhere(grace, w, NIN, path)
  }
  // The number is not a search key: it finds nobody.
  await grace.goto(`/sales/buyers?q=${NIN}`)
  await expect(grace.getByText('No buyers match these filters.')).toBeVisible()
  await w.settle()
  for (const r of w.responses)
    expect(digits(r.body), `search: ${r.url} returned the number`).not.toContain(NIN)
  await grace.goto('/')
  await palette(grace, NIN)
  await expect(grace.getByRole('option', { name: /Bola/ }).filter(notAskRow)).toHaveCount(0)
  // The palette's box holds what was typed, so only what came back is checked.
  await w.settle()
  for (const r of w.responses)
    expect(digits(r.body), `⌘K: ${r.url} returned the number`).not.toContain(NIN)
  await grace.keyboard.press('Escape')

  // The verifier's view: the dialog and the decision.
  const ngozi = await signInAt('landLegal')
  const v = watch(ngozi)
  await openBuyer(ngozi, BUYERS.bola)
  await ngozi.getByRole('button', { name: 'Verify KYC' }).click()
  await expect(ngozi.getByRole('alertdialog').getByText(/NIN •••••5926/)).toBeVisible()
  await expectNowhere(ngozi, v, NIN, "the verifier's dialog")
  await ngozi.getByRole('alertdialog').getByRole('button', { name: 'Verify KYC' }).click()
  await expect(toastOf(ngozi, `${BUYERS.bola}'s KYC is verified`)).toBeVisible()
  await expectNowhere(ngozi, v, NIN, 'after verifying')
})

test('A number typed and then discarded leaves nothing behind, and a passport number is as hidden as a NIN', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await openBuyer(grace, BUYERS.bola)
  const w = watch(grace)
  await grace.getByRole('button', { name: 'Add KYC' }).click()
  let sheet = sheetOf(grace, 'Add KYC')
  await sheet.getByRole('group', { name: 'ID type' }).getByText('NIN', { exact: true }).click()
  await sheet.getByLabel('ID number').fill(NIN)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await grace
    .getByRole('alertdialog')
    .getByRole('button', { name: /Discard/i })
    .click()
  await expect(sheet).toBeHidden()
  await expectNowhere(grace, w, NIN, 'after discarding')
  // Opening the sheet again starts with an empty box.
  await grace.getByRole('button', { name: 'Add KYC' }).click()
  sheet = sheetOf(grace, 'Add KYC')
  await expect(sheet.getByLabel('ID number')).toHaveValue('')

  await sheet.getByRole('group', { name: 'ID type' }).getByText('Passport', { exact: true }).click()
  await sheet.getByLabel('ID number').fill(PASSPORT)
  await sheet.getByLabel('ID expires').fill('2033-03-03')
  await sheet.getByLabel('Choose file').setInputFiles(ID_PHOTO)
  await sheet.getByLabel('Residential address').fill('9 Marina Road, Apapa')
  await sheet.getByLabel('Occupation').fill('Trader')
  await sheet.getByLabel(/^Source of funds/).selectOption('business')
  await sheet
    .getByRole('group', { name: /in public office/ })
    .getByText('No', { exact: true })
    .click()
  await sheet.getByRole('button', { name: 'Save KYC' }).click()
  await expect(toastOf(grace, 'KYC saved · ready to verify')).toBeVisible()
  await expect(grace.getByText('Passport •••••4433 · expires 3 Mar 2033')).toBeVisible()
  await expectNowhere(grace, w, PASSPORT, 'after saving a passport')
  await grace.reload()
  await expect(grace.getByText(/Passport •••••4433/)).toBeVisible()
  await expectNowhere(grace, w, PASSPORT, 'after a reload')
})
