import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expectAccessible, expectNoSidewaysScroll, phone } from '../support/allocation-click'
import { confirmOf, documentsOf, expect, openSale, test, toastOf } from '../support/allocations'
import {
  PHOTO,
  SIGNED_CONTRACT,
  uploadButtonOf,
  uploadContract,
  uploadSheetOf,
} from '../support/contracts'

// Click-through of the signed contract's screens (Sales slice 6 PR 6, owner's rule: every
// button): the Documents card's Upload signed contract, Upload new version, Download, Earlier
// versions and Remove this version; the upload sheet (Cancel, Esc, Back, the picker, a drop on
// desktop, a photo and a 26 MB PDF refused, no file, a date before the sale, Discard's Keep
// editing and Discard changes, offline, a server refusal, then Upload contract); the remove
// confirm (Cancel, Esc, the reason's check, submit). 1280 and 375 px; axe in light and dark.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

/** Answers contracts.add with the sale-ended refusal until `release()`. */
async function refuseAdd(page: Page) {
  let refusing = true
  await page.route('**/rpc/sales/contracts/add', (route) =>
    refusing
      ? route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            json: {
              defined: false,
              code: 'CONFLICT',
              status: 409,
              message: "This sale has ended, so its contract can't change.",
              data: { reason: 'sale_ended' },
            },
          }),
        })
      : route.continue(),
  )
  return () => {
    refusing = false
  }
}

/** Drops the signed PDF on the sheet's zone, as a mouse would from the desktop. */
async function dropContract(page: Page) {
  const base64 = readFileSync(SIGNED_CONTRACT).toString('base64')
  const dataTransfer = await page.evaluateHandle((data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    const transfer = new DataTransfer()
    transfer.items.add(new File([bytes], 'Signed contract.pdf', { type: 'application/pdf' }))
    return transfer
  }, base64)
  const zone = uploadSheetOf(page).getByText('Drop the signed PDF here')
  await zone.dispatchEvent('dragenter', { dataTransfer })
  await zone.dispatchEvent('drop', { dataTransfer })
}

test('the upload sheet: Cancel, Esc and Back; refusals in plain words; Discard; offline; a server refusal; then v1', async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  await openSale(grace, 'Adaeze Okonkwo')
  const docs = documentsOf(grace)
  const open = uploadButtonOf(grace)
  const sheet = uploadSheetOf(grace)
  await expect(docs.getByText('No signed contract yet.')).toBeVisible()
  await expectNoSidewaysScroll(grace)

  // Clean, it closes at once: Cancel, Esc, Back.
  await open.click()
  await expect(sheet).toBeVisible()
  await expect(grace).toHaveURL(/sheet=upload-contract/)
  await expect(sheet).toContainText('Contract of sale · A-14 · Adaeze Okonkwo')
  await expectAccessible(grace)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toBeHidden()
  await expect(grace).not.toHaveURL(/sheet=/)
  await open.click()
  await grace.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await open.click()
  await expect(sheet).toBeVisible()
  await grace.goBack()
  await expect(sheet).toBeHidden()
  await expect(grace.getByRole('heading', { level: 1 })).toContainText('SUB-')

  // Nothing picked, and a date before the sale: caught before anything is sent.
  await open.click()
  const submit = sheet.getByRole('button', { name: 'Upload contract' })
  await sheet.getByLabel('Signed on (optional)').fill('2020-01-01')
  await submit.click()
  await expect(sheet.getByText('Add the signed contract as one PDF.')).toBeVisible()
  await expect(
    sheet.getByText(/^The signed date can't be before the sale was made on/),
  ).toBeVisible()
  await expect(sheet.getByLabel('Choose file')).toBeFocused()
  await expectAccessible(grace)

  // A photo and a 26 MB PDF are refused before a byte goes up.
  await sheet.getByLabel('Choose file').setInputFiles(PHOTO)
  await expect(
    sheet.getByText(
      "family-receipt.png wasn't added. Upload the signed contract as one PDF, up to 25 MB.",
    ),
  ).toBeVisible()
  await sheet.getByLabel('Choose file').setInputFiles({
    name: 'big-scan.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.alloc(26 * 1024 * 1024, 0x20),
  })
  await expect(sheet.getByText(/^big-scan\.pdf wasn't added\./)).toBeVisible()
  await expect(sheet.getByRole('list', { name: 'Files' })).toHaveCount(0)

  // Something typed: leaving asks. Keep editing keeps it; Discard changes closes.
  await sheet.getByLabel('Note (optional)').fill('Scanned at the site office')
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  const discard = confirmOf(grace, 'Discard your changes?')
  await expect(discard).toBeVisible()
  await expectAccessible(grace)
  await discard.getByRole('button', { name: 'Keep editing' }).click()
  await expect(sheet.getByLabel('Note (optional)')).toHaveValue('Scanned at the site office')
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await discard.getByRole('button', { name: 'Discard changes' }).click()
  await expect(sheet).toBeHidden()

  // The file: dropped on a desktop, picked on a phone.
  await open.click()
  if (phone(testInfo)) await sheet.getByLabel('Choose file').setInputFiles(SIGNED_CONTRACT)
  else await dropContract(grace)
  await expect(sheet.getByText('Uploaded', { exact: true })).toBeVisible()

  // Offline: the button waits and says why; nothing typed is lost.
  await grace.context().setOffline(true)
  await expect(
    sheet.getByText("You're offline. Upload the contract once you're back online."),
  ).toBeVisible()
  await expect(submit).toBeDisabled()
  await grace.context().setOffline(false)

  // A server refusal stays in the sheet in its words, the file kept.
  const release = await refuseAdd(grace)
  await submit.click()
  await expect(sheet.getByText("This sale has ended, so its contract can't change.")).toBeVisible()
  await expect(sheet.getByText('Uploaded', { exact: true })).toBeVisible()
  release()

  await submit.click()
  await expect(toastOf(grace, 'Signed contract uploaded · v1')).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(docs.getByText('Contract of sale v1')).toBeVisible()
  await expect(docs.getByRole('button', { name: 'Upload new version' })).toBeVisible()
  await expectAccessible(grace)
})

test("the card's buttons and the remove confirm, as the owner in dark mode: Download, Earlier versions, Remove (Cancel, Esc, the reason, submit)", async ({
  signIn,
}) => {
  const owner = await signIn('owner')
  await owner.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
  // Chidi's v1 is seeded; v2 and v3 make an earlier version to remove and a current one.
  await openSale(owner, 'Chidi Eze')
  const docs = documentsOf(owner)
  await expect(docs.getByText('Contract of sale v1')).toBeVisible()
  await uploadContract(owner, 2, 'Scanned twice by mistake')
  await uploadContract(owner, 3)
  await expectNoSidewaysScroll(owner)
  await expectAccessible(owner)

  const current = owner.waitForEvent('download')
  await docs.getByRole('button', { name: 'Download, contract v3' }).click()
  expect((await current).suggestedFilename()).toMatch(/^SUB-\d{4} · Signed contract v3\.pdf$/)

  // Earlier versions: open, each with Download and Remove; close again.
  const earlier = docs.getByRole('button', { name: 'Earlier versions · 2' })
  await earlier.click()
  await expect(earlier).toHaveAttribute('aria-expanded', 'true')
  const list = docs.getByRole('list', { name: 'Earlier versions' })
  await expect(list.getByText('Scanned twice by mistake')).toBeVisible()
  const older = owner.waitForEvent('download')
  await list.getByRole('button', { name: 'Download, contract v1' }).click()
  expect((await older).suggestedFilename()).toMatch(/^SUB-\d{4} · Signed contract v1\.pdf$/)
  await expectAccessible(owner)

  // Remove v2 (an earlier one): Cancel, Esc, then the reason's check, then for real.
  const remove = list.getByRole('button', { name: 'Remove this version, contract v2' })
  const confirm = confirmOf(owner, 'Remove contract v2?')
  await remove.click()
  await expect(confirm).toBeVisible()
  await expect(confirm.getByLabel('Why?')).toBeFocused()
  await expect(confirm).toContainText('kept in the history')
  await expectAccessible(owner)
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirm).toBeHidden()
  await remove.click()
  await owner.keyboard.press('Escape')
  await expect(confirm).toBeHidden()
  await remove.click()
  await confirm.getByRole('button', { name: 'Remove v2' }).click()
  await expect(confirm.getByText('Say why, in a few words')).toBeVisible()
  await confirm.getByLabel('Why?').fill('Duplicate scan')
  await confirm.getByRole('button', { name: 'Remove v2' }).click()
  await expect(toastOf(owner, 'Contract v2 removed')).toBeVisible()
  await expect(confirm).toBeHidden()
  await expect(list.getByText(/^Removed .* by Olumide Bankole: Duplicate scan$/)).toBeVisible()
  await expect(list.getByRole('button', { name: 'Remove this version, contract v2' })).toHaveCount(
    0,
  )

  // The current one: removing it says which becomes current.
  await docs.getByRole('button', { name: 'Remove this version, contract v3' }).click()
  const top = confirmOf(owner, 'Remove contract v3?')
  await expect(top).toContainText('Version 1 becomes the current contract.')
  await top.getByLabel('Why?').fill('Unsigned page included')
  await top.getByRole('button', { name: 'Remove v3' }).click()
  await expect(toastOf(owner, 'Contract v3 removed')).toBeVisible()
  await expect(docs.getByText('Contract of sale v1')).toBeVisible()
  // The button that opened the confirm is gone: focus waits on the contract's title.
  await expect(docs.getByText('Contract of sale v1')).toBeFocused()
  await earlier.click()
  await expect(earlier).toHaveAttribute('aria-expanded', 'false')
  await expectAccessible(owner)
})

test.describe('with Facility', () => {
  test.use({ fixtureOption: 'facility' })

  test('Facility and an auditor see only that a contract is on file; a sale with none says so', async ({
    signIn,
  }) => {
    const kunle = await signIn('facility')
    await openSale(kunle, 'Chidi Eze')
    await expect(documentsOf(kunle).getByText('Signed contract on file')).toBeVisible()
    await expect(
      documentsOf(kunle).getByRole('button', { name: /contract|^Upload|^Remove this/ }),
    ).toHaveCount(0)
    await expectAccessible(kunle)

    const kemi = await signIn('auditor')
    await openSale(kemi, 'Adaeze Okonkwo')
    await expect(documentsOf(kemi).getByText('No signed contract yet.')).toBeVisible()
    await expect(documentsOf(kemi).getByRole('button', { name: /contract|^Upload/ })).toHaveCount(0)
    // The address can't open the sheet without Sales edit.
    const address = new URL(kemi.url())
    address.searchParams.set('sheet', 'upload-contract')
    await kemi.goto(address.toString())
    await expect(uploadSheetOf(kemi)).toHaveCount(0)
  })
})
