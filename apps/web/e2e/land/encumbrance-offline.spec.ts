import type { Locator, Page } from '@playwright/test'
import { expect, PARCELS, parcelOf, SURVEY_PDF, test, toastOf } from '../support/land'

// J-LND-03, Offline: Record and Send for approval are off with the slice-1 line, and what was
// typed stays. Coming back online makes them work, and only one claim or request results.

const SEND_OFFLINE_LINE = "You're offline. What you typed is kept; send when you're back online."
const OFFLINE_LINE = "You're offline. Your changes are kept; save when you're back online."
const FOLU = 'Plot 22, Folu Ayo'
const IDU = 'Idu family land'

async function openParcel(page: Page, id: string, name: string) {
  await page.goto(`/land/${id}`)
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
}

async function attach(sheet: Locator) {
  await sheet.getByLabel('Choose file', { exact: true }).setInputFiles(SURVEY_PDF)
  await expect(sheet.getByText('Uploaded', { exact: true })).toBeVisible()
}

test('offline, Record is off with the reason and what was typed stays, then it records once when back online', async ({
  land,
  signIn,
}) => {
  const page = await signIn('landLegal')
  await openParcel(page, parcelOf(land, PARCELS.folu).id, FOLU)
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Add encumbrance' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add encumbrance' })
  await sheet.getByLabel('Type').selectOption({ label: 'Caveat' })
  await sheet.getByLabel('Claimant or holder').fill('Ogunleye family')
  await sheet.getByLabel('Reference').fill('CV/LAG/2026/0042')
  await attach(sheet)
  const record = sheet.getByRole('button', { name: 'Record and block sales' })
  await expect(record).toBeEnabled()

  await page.context().setOffline(true)

  await expect(record).toBeDisabled()
  await expect(sheet.getByText(OFFLINE_LINE)).toBeVisible()
  await expect(sheet.getByLabel('Claimant or holder')).toHaveValue('Ogunleye family')
  await expect(sheet.getByLabel('Reference')).toHaveValue('CV/LAG/2026/0042')

  await page.context().setOffline(false)
  await expect(record).toBeEnabled()
  await record.click()

  await expect(toastOf(page, 'Caveat recorded. Sales on this parcel are blocked.')).toBeVisible()
  await expect(sheet).toBeHidden()
  await page.getByRole('tab', { name: /^Encumbrances/ }).click()
  const active = page.getByRole('list', { name: 'Active encumbrances' }).getByRole('listitem')
  await expect(active).toHaveCount(1)
  await expect(active).toContainText('CV/LAG/2026/0042')
})

test('offline, Send for approval is off with the reason and the reason typed stays, then the request is sent when back online', async ({
  land,
  signIn,
}) => {
  const page = await signIn('landLegal')
  await openParcel(page, parcelOf(land, PARCELS.idu).id, IDU)
  const banner = page.getByRole('region', { name: 'Encumbrance' })
  await banner.getByRole('button', { name: 'Clear', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear encumbrance' })
  await attach(sheet)

  await page.context().setOffline(true)

  await expect(sheet.getByRole('button', { name: 'Send for approval' })).toBeDisabled()
  await expect(sheet.getByText(OFFLINE_LINE)).toBeVisible()

  await page.context().setOffline(false)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  const send = page.getByRole('dialog', { name: 'Send for approval' })
  const why = 'The Okafor family withdrew the caveat in writing'
  await send.getByLabel('Why?').fill(why)
  const confirm = send.getByRole('button', { name: 'Send for approval' })

  await page.context().setOffline(true)

  await expect(confirm).toBeDisabled()
  await expect(send.getByLabel('Why?')).toHaveValue(why)

  await page.context().setOffline(false)
  await expect(confirm).toBeEnabled()
  await confirm.click()

  await expect(toastOf(page, /^Sent to .* for approval$/)).toBeVisible()
  await expect(banner).toContainText('Clearing waiting for approval by')
  await expect(banner.getByRole('button', { name: 'Clear', exact: true })).toHaveCount(0)
})

// J-LND-03: offline, Send for approval is off and the sheet says why.
test('offline, the Why? dialog says why Send for approval is off', async ({ land, signIn }) => {
  const page = await signIn('landLegal')
  await openParcel(page, parcelOf(land, PARCELS.idu).id, IDU)
  await page
    .getByRole('region', { name: 'Encumbrance' })
    .getByRole('button', { name: 'Clear', exact: true })
    .click()
  const sheet = page.getByRole('dialog', { name: 'Clear encumbrance' })
  await attach(sheet)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  const send = page.getByRole('dialog', { name: 'Send for approval' })

  await page.context().setOffline(true)

  await expect(send.getByText(SEND_OFFLINE_LINE)).toBeVisible()
})
