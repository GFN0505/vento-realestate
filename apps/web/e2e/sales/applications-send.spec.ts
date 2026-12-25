import type { Locator, Page } from '@playwright/test'
import { releaseFlags } from '../support/fixtures'
import { notAskRow } from '../support/not-ask-row'
import { api, expect, type SalesFixture, test, visible } from '../support/sales'

// J-SAL-11, the send part (Sales slice 4 PR 4): Grace sends Adaeze a form from Buyers in three
// taps, copies the link, prints the blank form for a walk-in, sends it again (the old link is
// withdrawn) and withdraws the new one. A unit's ⋯ and ⌘K open the same sheet.

test.setTimeout(120_000)

const VG = 'Victoria Gardens Phase 2'

function vgOf(fixture: SalesFixture): string {
  const id = fixture.projects[VG]
  if (!id) throw new Error(`${VG} is missing`)
  return id
}

const sheetOf = (page: Page) => page.getByRole('dialog', { name: 'Send application form' })

async function linkIn(sheet: Locator): Promise<string> {
  const field = sheet.getByRole('textbox', { name: 'Application link' })
  await expect(field).toHaveValue(/\/apply\/[\w-]+$/)
  return field.inputValue()
}

/** The row or card of an application, by the applicant's name. */
const rowOf = (page: Page, text: string) =>
  page.getByRole('row').or(page.getByRole('listitem')).filter({ hasText: text })

test('Grace sends a form from Buyers, copies it, prints the blank form, sends again and withdraws', async ({
  fixture,
  signIn,
}) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  const desktop = test.info().project.name === 'desktop'

  // Tap 1: Buyers → Send application form.
  await grace.goto('/sales/buyers')
  await visible(grace, 'Send application form').click()
  const sheet = sheetOf(grace)
  await expect(sheet).toBeVisible()
  await expect(sheet.getByText('The link works once and expires in 14 days.')).toBeVisible()

  // Nothing remembered yet and several projects: Grace chooses.
  const project = sheet.getByLabel('Project')
  await expect(project).toHaveValue('')
  await sheet.getByRole('button', { name: 'Create link' }).click()
  await expect(sheet.getByText('Choose a project', { exact: true }).last()).toBeVisible()
  await project.selectOption({ label: VG })
  // The company still uses the neutral declaration: a warning, never a block.
  await expect(sheet.getByText(/uses the default declaration/)).toBeVisible()
  await sheet.getByLabel('Their name (optional)').fill('Adaeze Okonkwo')
  await sheet.getByRole('textbox', { name: 'Their phone (optional)' }).fill('803 123 4567')
  const interest = sheet.getByLabel('Interested in (optional)')
  await expect(interest).toBeEnabled()
  await interest.selectOption({ index: 1 })

  // Tap 2: Create link.
  await sheet.getByRole('button', { name: 'Create link' }).click()
  await expect(
    grace.getByText(
      /^Application link ready for Adaeze\. It works once and expires on \d{1,2} \w{3}\.$/,
    ),
  ).toBeVisible()
  await expect(sheet.getByRole('heading', { name: 'Link ready for Adaeze' })).toBeVisible()
  const first = await linkIn(sheet)
  // The device remembers the project and the country code, never who the form went to.
  const remembered = await grace.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key]) => key.startsWith('vento:applications:send:'))
      .map(([, value]) => value),
  )
  expect(remembered.map((v) => JSON.parse(v))).toEqual([
    { projectId: vgOf(fixture), phoneCountry: 'NG' },
  ])
  expect(remembered.join()).not.toMatch(/Adaeze|803/)

  // Tap 3 on a desktop is Copy link (phones share).
  if (desktop) {
    await grace.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await sheet.getByRole('button', { name: 'Copy link' }).click()
    await expect(grace.getByText('Link copied')).toBeVisible()
    expect(await grace.evaluate(() => navigator.clipboard.readText())).toBe(first)
  }

  // Print form: the blank branded PDF.
  const [download] = await Promise.all([
    grace.waitForEvent('download'),
    sheet.getByRole('button', { name: 'Print form' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/\.pdf$/)

  // Done goes back to Buyers.
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toBeHidden()
  await expect(grace).toHaveURL(/\/sales\/buyers/)

  // The Applications tab lists it, Sent.
  await grace.getByRole('link', { name: 'Applications' }).click()
  await expect(grace).toHaveURL(/\/sales\/applications/)
  const row = rowOf(grace, 'Adaeze Okonkwo')
  await expect(row).toHaveCount(1)
  await expect(row.getByText('Sent', { exact: true })).toBeVisible()

  // Send again: a new link in the sheet, and the old one is withdrawn as replaced.
  const number = (
    await row
      .getByText(/^APP-\d{4}/)
      .first()
      .textContent()
  )?.match(/APP-\d{4}/)?.[0]
  if (!number) throw new Error('No APP number on the row')
  await grace.getByRole('button', { name: `Actions for ${number}` }).click()
  await grace.getByRole('menuitem', { name: 'Send again' }).click()
  await expect(sheet.getByRole('heading', { name: 'Link ready for Adaeze' })).toBeVisible()
  const second = await linkIn(sheet)
  expect(second).not.toBe(first)
  await expect(sheet.getByText(`The earlier link (${number}) no longer works.`)).toBeVisible()
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toBeHidden()
  await expect(grace.getByText(`Replaced by APP-`).first()).toBeVisible()

  // Withdraw link: asks, then stops it at once.
  const live = rowOf(grace, 'Adaeze Okonkwo').filter({ hasText: 'Sent' })
  const liveNumber = (
    await live
      .getByText(/APP-\d{4}/)
      .first()
      .textContent()
  )?.match(/APP-\d{4}/)?.[0]
  if (!liveNumber) throw new Error('No live link')
  await grace.getByRole('button', { name: `Actions for ${liveNumber}` }).click()
  await grace.getByRole('menuitem', { name: 'Withdraw link' }).click()
  const confirm = grace.getByRole('alertdialog')
  await expect(confirm.getByText(/stops working at once/)).toBeVisible()
  await confirm.getByRole('button', { name: 'Withdraw link' }).click()
  await expect(grace.getByText(`${liveNumber} link withdrawn`)).toBeVisible()
  await expect(rowOf(grace, 'Adaeze Okonkwo').filter({ hasText: 'Sent' })).toHaveCount(0)

  // The project is remembered on this device for the next send.
  await visible(grace, 'Send application form').click()
  await expect(sheetOf(grace).getByLabel('Project')).toHaveValue(vgOf(fixture))
})

test("a unit's ⋯ opens the sheet on that unit, and closing goes back to the unit", async ({
  fixture,
  signIn,
}) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  await grace.goto('/sales/units')
  const units = await api<{ items: { id: string; number: string; listPrice: string | null }[] }>(
    grace,
    'sales/units/list',
    {
      projectId: vgOf(fixture),
      status: 'available',
      page: 1,
      pageSize: 20,
      sort: 'number',
      dir: 'asc',
    },
  )
  const unit = units.items.find((u) => u.listPrice !== null)
  if (!unit) throw new Error('No unit for sale on Victoria Gardens')

  await grace.goto(`/sales/units/${unit.id}`)
  await grace.getByRole('button', { name: 'More actions' }).first().click()
  await grace.getByRole('menuitem', { name: 'Send application form' }).click()
  const sheet = sheetOf(grace)
  await expect(sheet.getByLabel('Project')).toHaveValue(vgOf(fixture))
  await expect(sheet.getByLabel('Interested in (optional)')).toHaveValue(`unit:${unit.id}`)
  await grace.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(grace).toHaveURL(new RegExp(`/sales/units/${unit.id}`))
})

test('⌘K sends an application form and goes to Applications', async ({ fixture, signIn }) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  await grace.goto('/sales/units')
  const palette = grace.getByRole('dialog', { name: 'Search or run a command' })
  await grace.getByRole('button', { name: /Search or run a command/ }).click()
  await palette.getByRole('combobox').fill('send application')
  await grace.getByRole('option', { name: 'Send application form' }).filter(notAskRow).click()
  await expect(sheetOf(grace)).toBeVisible()
  await grace.keyboard.press('Escape')
  await expect(grace).toHaveURL(/\/sales\/units/)

  await grace.getByRole('button', { name: /Search or run a command/ }).click()
  await palette.getByRole('combobox').fill('applications')
  await grace.getByRole('option', { name: 'Go to Applications' }).filter(notAskRow).click()
  await expect(grace.getByRole('heading', { name: 'Applications', level: 1 })).toBeVisible()
})

test('someone who can only view Sales gets no sheet from ?sheet=send', async ({
  fixture,
  signIn,
}) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const kemi = await signIn('auditor')
  await kemi.goto('/sales/applications?sheet=send')
  await expect(kemi.getByRole('heading', { name: 'Applications', level: 1 })).toBeVisible()
  await expect(kemi).not.toHaveURL(/sheet=send/)
  await expect(sheetOf(kemi)).toHaveCount(0)
  await expect(kemi.getByRole('button', { name: 'Send application form' })).toHaveCount(0)
})
