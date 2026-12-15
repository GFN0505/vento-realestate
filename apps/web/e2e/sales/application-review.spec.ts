import AxeBuilder from '@axe-core/playwright'
import type { Browser, Page } from '@playwright/test'
import { releaseFlags } from '../support/fixtures'
import { settle } from '../support/projects'
import { api, expect, type SalesFixture, test, visible } from '../support/sales'

// J-SAL-11, the review part (Sales slice 4 PR 5): Grace sends Adaeze a form, Adaeze fills it in
// on the public page, Home shows "Application from Adaeze Okonkwo to review" → Review (1) →
// Accept (2) → the done panel → the buyer's page with "From their application". Then the other
// ways a review ends: Use {name} on a phone match, an ID already on a buyer's KYC, Decline
// (Other with a note, and Asked us to stop), the scan's download, and a read-only reviewer.

test.setTimeout(150_000)

const VG = 'Victoria Gardens Phase 2'

type Applicant = { name: string; phone: string; nin: string }

const ADAEZE: Applicant = { name: 'Adaeze Okonkwo', phone: '8031234567', nin: '70123456789' }

/** Grace sends a link on Victoria Gardens Phase 2 (the send sheet is applications-send.spec). */
async function send(
  fixture: SalesFixture,
  grace: Page,
  name: string,
  unitId?: string,
): Promise<string> {
  const projectId = fixture.projects[VG]
  if (!projectId) throw new Error(`${VG} is missing`)
  const sent = await api<{ url: string }>(grace, 'sales/applications/send', {
    projectId,
    prospect: { name },
    ...(unitId && { interest: { unitId } }),
  })
  return new URL(sent.url).pathname
}

/** A real JPEG, drawn by the browser itself. */
async function jpeg(browser: Browser): Promise<Buffer> {
  const maker = await browser.newPage()
  const base64 = await maker.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 200
    const draw = canvas.getContext('2d')
    if (draw) draw.fillRect(0, 0, 320, 200)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9))
    const bytes = new Uint8Array(await (blob ?? new Blob()).arrayBuffer())
    let text = ''
    for (const b of bytes) text += String.fromCharCode(b)
    return btoa(text)
  })
  await maker.close()
  return Buffer.from(base64, 'base64')
}

/** The prospect fills in the public form (the long page, as Opera Mini sends it) and submits. */
async function submit(browser: Browser, path: string, who: Applicant): Promise<void> {
  const photo = await jpeg(browser)
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto(path)
  const field = (name: string) => page.locator(`[name="${name}"]`)
  await page.locator('input[name="kind"][value="individual"]').check()
  await field('name').fill(who.name)
  await field('phone').fill(who.phone)
  await field('address').fill('14 Admiralty Way, Lekki Phase 1, Lagos')
  await page.locator('input[name="idType"][value="nin"]').check()
  await field('idNumber').fill(who.nin)
  await field('idScanFile').setInputFiles({
    name: 'nin.jpg',
    mimeType: 'image/jpeg',
    buffer: photo,
  })
  await field('occupation').fill('Architect')
  await field('sourceOfFunds').selectOption('employment')
  await page.locator('input[name="pep"][value="no"]').check()
  await field('declarationConfirmed').check()
  await field('declarationName').fill(who.name)
  await page.getByRole('button', { name: 'Submit application' }).click()
  await expect(page.getByRole('heading', { name: /^Thank you, / })).toBeVisible()
  await context.close()
}

/** Sends and fills in one application; returns its review's path. */
async function waiting(
  fixture: SalesFixture,
  grace: Page,
  browser: Browser,
  who: Applicant,
  unitId?: string,
): Promise<string> {
  const path = await send(fixture, grace, who.name, unitId)
  await submit(browser, path, who)
  const list = await api<{ items: { id: string; applicantName: string }[] }>(
    grace,
    'sales/applications/list',
    { chip: 'to_review', q: who.name },
  )
  const id = list.items[0]?.id
  if (!id) throw new Error(`${who.name}'s application isn't waiting`)
  return `/sales/applications/${id}`
}

test('J-SAL-11: from Home, Review then Accept makes Adaeze a buyer with her application on her page', async ({
  fixture,
  signIn,
  browser,
}) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  await waiting(fixture, grace, browser, ADAEZE)

  // Home: the queue item, then Review (1).
  await grace.goto('/')
  const queue = grace.getByRole('list', { name: 'Your queue' })
  await expect(queue.getByText('Application from Adaeze Okonkwo to review')).toBeVisible()
  await queue.getByRole('link', { name: /^Review: Application from Adaeze Okonkwo/ }).click()

  await expect(
    grace.getByRole('heading', { level: 1, name: /APP-\d+.*Adaeze Okonkwo/ }),
  ).toBeVisible()
  await expect(grace.getByText(/^Victoria Gardens Phase 2 · submitted \d/)).toBeVisible()
  await expect(grace.getByText(/^NIN •••••6789$/)).toBeVisible()
  // The ID number itself is never on the page.
  await expect(grace.locator('body')).not.toContainText(ADAEZE.nin)

  // Accept (2): the done panel.
  await visible(grace, 'Accept').click()
  await expect(
    grace.getByRole('heading', {
      name: 'Adaeze Okonkwo is a buyer. KYC is waiting for verification.',
    }),
  ).toBeFocused()
  await expect(grace.getByText('Accepted', { exact: true }).first()).toBeVisible()

  // Open buyer: her page, KYC pending, and "From their application".
  await grace.getByRole('link', { name: 'Open buyer' }).click()
  await expect(grace.getByRole('heading', { level: 1, name: 'Adaeze Okonkwo' })).toBeVisible()
  await expect(grace.getByText('Pending verification').first()).toBeVisible()
  const card = grace.getByRole('region', { name: 'From their application' })
  await expect(card.getByText(/^Declared by Adaeze Okonkwo on \d/)).toBeVisible()
  await expect(card.getByRole('link', { name: /^APP-\d+$/ })).toBeVisible()

  // Home is clear again.
  await grace.goto('/')
  await expect(grace.getByText('Nothing to review or allocate.')).toBeVisible()
})

test('Use {name} on a phone match makes the existing contact the buyer', async ({
  fixture,
  signIn,
  browser,
}) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  await api(grace, 'sales/buyers/create', {
    kind: 'individual',
    name: 'Chidi Eze',
    phone: '+2348035550101',
    country: 'NG',
  })
  const path = await waiting(fixture, grace, browser, {
    name: 'Chidinma Eze',
    phone: '8035550101',
    nin: '70123450001',
  })
  await grace.goto(path)
  await expect(
    grace.getByText(/^This phone number belongs to Chidi Eze \(buyer since/),
  ).toBeVisible()
  await grace.getByRole('button', { name: 'Use Chidi Eze' }).click()
  await expect(
    grace.getByRole('heading', { name: 'Chidi Eze is a buyer. KYC is waiting for verification.' }),
  ).toBeVisible()
})

test('an ID already on a buyer’s KYC offers only Use them or Decline', async ({
  fixture,
  signIn,
  browser,
}) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  const chidi = await api<{ id: string }>(grace, 'sales/buyers/create', {
    kind: 'individual',
    name: 'Chidi Eze',
    phone: '+2348035550202',
    country: 'NG',
  })
  const kyc = await api<{ version: number }>(grace, 'sales/kyc/get', { contactId: chidi.id })
  await api(grace, 'sales/kyc/save', {
    contactId: chidi.id,
    expectedVersion: kyc.version,
    idType: 'nin',
    idNumber: '70123450002',
  })
  const path = await waiting(fixture, grace, browser, {
    name: 'Ngozi Obi',
    phone: '8035550303',
    nin: '70123450002',
  })
  await grace.goto(path)
  await expect(grace.getByText("This ID is already on Chidi Eze's KYC.")).toBeVisible()
  await expect(
    grace.getByText('An ID can only belong to one buyer, so use them or decline.'),
  ).toBeVisible()
  await expect(grace.getByRole('button', { name: /^Accept/ })).toHaveCount(0)
  await expect(visible(grace, 'Decline')).toBeVisible()
  await expect(grace.getByRole('button', { name: 'Use Chidi Eze' })).toBeVisible()
})

test('Decline asks why: Other needs a note, and Asked us to stop erases the details at once', async ({
  fixture,
  signIn,
  browser,
}) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  const first = await waiting(fixture, grace, browser, ADAEZE)
  await grace.goto(first)
  await visible(grace, 'Decline').click()
  const dialog = grace.getByRole('alertdialog', { name: 'Why are you declining?' })
  await expect(grace).toHaveURL(/sheet=decline/)
  await dialog.getByRole('radio', { name: 'Other' }).click()
  await dialog.getByRole('button', { name: 'Decline application' }).click()
  await expect(dialog.getByText('Say why you’re declining')).toBeVisible()
  await dialog.getByLabel('Note').fill('Looking to rent, not buy')
  await dialog.getByRole('button', { name: 'Decline application' }).click()
  await expect(dialog).toBeHidden()
  await expect(grace.getByText(/^Declined by .+ · Other$/)).toBeVisible()
  await expect(grace.getByText('“Looking to rent, not buy”')).toBeVisible()

  const second = await waiting(fixture, grace, browser, {
    name: 'Tolu Adebayo',
    phone: '8035550404',
    nin: '70123450004',
  })
  await grace.goto(second)
  await visible(grace, 'Decline').click()
  await dialog.getByRole('radio', { name: 'Asked us to stop' }).click()
  await expect(dialog.getByText(/erased now/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Decline and erase details' }).click()
  await expect(grace.getByText(/^Details erased .+ · Asked us to stop$/)).toBeVisible()
  await expect(grace.getByText('Tolu Adebayo')).toHaveCount(0)
})

test('the ID photo downloads, never opening in the browser', async ({
  fixture,
  signIn,
  browser,
}) => {
  test.skip(test.info().project.name !== 'desktop', 'one download is enough')
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  await grace.goto(await waiting(fixture, grace, browser, ADAEZE))
  const [download] = await Promise.all([
    grace.waitForEvent('download'),
    grace.getByRole('button', { name: 'Download ID scan' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^APP-\d+ · ID scan/)
  // Still on the review.
  await expect(grace.getByRole('heading', { level: 1, name: /Adaeze Okonkwo/ })).toBeVisible()
})

test('a reviewer with Sales view only reads it: no KYC, no Accept or Decline', async ({
  fixture,
  signIn,
  browser,
}) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  const path = await waiting(fixture, grace, browser, ADAEZE)
  const kemi = await signIn('auditor')
  await kemi.goto(path)
  await expect(kemi.getByRole('heading', { level: 1, name: /Adaeze Okonkwo/ })).toBeVisible()
  await expect(kemi.getByText('Ask someone who handles KYC to see the ID.')).toBeVisible()
  await expect(
    kemi.getByText('Only your sales team can accept or decline applications.'),
  ).toBeVisible()
  await expect(kemi.getByRole('button', { name: /^(Accept|Decline|Download)/ })).toHaveCount(0)
  await expect(kemi.locator('body')).not.toContainText('•••••')

  // Home: nothing to act on, so no queue item; an owner, who can, gets it.
  await kemi.goto('/')
  await expect(
    kemi.getByRole('heading', { name: /^Good (morning|afternoon|evening)/ }),
  ).toBeVisible()
  await expect(kemi.getByText('Application from Adaeze Okonkwo to review')).toHaveCount(0)
  const owner = await signIn('owner')
  await owner.goto('/')
  await expect(owner.getByText('Application from Adaeze Okonkwo to review')).toBeVisible()

  // Settings → Application form: read-only, with the saved form's preview.
  await kemi.goto('/settings/application-form')
  await expect(
    kemi.getByText(/Only people who edit documents for .+ can change this form\./),
  ).toBeVisible()
  await expect(kemi.getByTitle('Preview: application form')).toBeVisible()
})

/** A unit on Victoria Gardens that can be sold now. */
async function forSale(page: Page, fixture: SalesFixture): Promise<{ id: string; number: string }> {
  const units = await api<{
    items: { id: string; number: string; listPrice: string | null; blocked: boolean }[]
  }>(page, 'sales/units/list', {
    projectId: fixture.projects[VG],
    status: 'available',
    page: 1,
    pageSize: 20,
    sort: 'number',
    dir: 'asc',
  })
  const unit = units.items.find((u) => u.listPrice !== null && !u.blocked)
  if (!unit) throw new Error('No unit for sale on Victoria Gardens')
  return unit
}

test('the done panel reserves the unit they named for the new buyer, as a separate step', async ({
  fixture,
  signIn,
  browser,
}) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  const unit = await forSale(grace, fixture)
  await grace.goto(await waiting(fixture, grace, browser, ADAEZE, unit.id))
  await expect(grace.getByText('Still available')).toBeVisible()
  await visible(grace, 'Accept').click()
  await expect(grace.getByRole('link', { name: 'Start subscription' })).toBeVisible()
  // Accept reserved nothing: the unit is still available until Reserve.
  const reserve = grace.getByRole('button', { name: `Reserve ${unit.number}` })
  await reserve.click()
  const sheet = grace.getByRole('dialog', { name: `Reserve ${unit.number}` })
  // The buyer is fixed: said, not picked again.
  await expect(sheet.getByText('Adaeze Okonkwo', { exact: true })).toBeVisible()
  await expect(sheet.getByRole('searchbox', { name: 'Buyer' })).toHaveCount(0)
  await sheet.getByRole('button', { name: /^Reserve for/ }).click()
  await expect(grace).toHaveURL(new RegExp(`/sales/units/${unit.id}`))
})

async function expectNoSeriousViolations(page: Page) {
  await settle(page)
  const { violations } = await new AxeBuilder({ page }).analyze()
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
  ).toEqual([])
}

for (const theme of ['light', 'dark'] as const) {
  test(`the review, Decline, the done panel and an erased application pass axe (${theme})`, async ({
    fixture,
    signIn,
    browser,
  }) => {
    releaseFlags(fixture.organizationId, ['sales.applications'])
    const grace = await signIn('sales')
    if (theme === 'dark')
      await grace.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
    const first = await waiting(fixture, grace, browser, ADAEZE)
    const second = await waiting(fixture, grace, browser, {
      name: 'Tolu Adebayo',
      phone: '8035550404',
      nin: '70123450004',
    })

    await grace.goto(first)
    await expect(grace.getByText(/^NIN •••••6789$/)).toBeVisible()
    await expectNoSeriousViolations(grace)
    await visible(grace, 'Accept').click()
    await expect(grace.getByRole('heading', { name: /is a buyer/ })).toBeVisible()
    await expectNoSeriousViolations(grace)

    await grace.goto(second)
    await visible(grace, 'Decline').click()
    const dialog = grace.getByRole('alertdialog', { name: 'Why are you declining?' })
    await dialog.getByRole('radio', { name: 'Other' }).click()
    await dialog.getByRole('button', { name: 'Decline application' }).click()
    await expect(dialog.getByText('Say why you’re declining')).toBeVisible()
    await expectNoSeriousViolations(grace)
    await dialog.getByRole('radio', { name: 'Asked us to stop' }).click()
    await dialog.getByRole('button', { name: 'Decline and erase details' }).click()
    await expect(grace.getByText(/^Details erased .+ · Asked us to stop$/)).toBeVisible()
    // Focus lands on the heading, not on a button that has gone.
    await expect(grace.getByRole('heading', { level: 1 })).toBeFocused()
    await expectNoSeriousViolations(grace)
  })
}

test('on a phone, Accept and Decline sit in a bar that covers nothing and never scrolls sideways', async ({
  fixture,
  signIn,
  browser,
}) => {
  test.skip(test.info().project.name !== 'mobile', 'the bar is for phones')
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  await grace.goto(await waiting(fixture, grace, browser, ADAEZE))
  const bar = grace.getByRole('button', { name: 'Accept' }).locator('visible=true')
  await expect(bar).toBeVisible()
  const sideways = () =>
    grace.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    )
  expect(await sideways()).toBe(false)
  // Scrolled to the end, the last card ends above the bar.
  await grace.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  const last = await grace.getByRole('region', { name: 'Declaration' }).boundingBox()
  const top = await bar.boundingBox()
  expect((last?.y ?? 0) + (last?.height ?? 0)).toBeLessThanOrEqual(top?.y ?? 0)

  await visible(grace, 'Decline').click()
  const dialog = grace.getByRole('alertdialog', { name: 'Why are you declining?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await bar.click()
  await expect(grace.getByRole('heading', { name: /is a buyer/ })).toBeFocused()
  expect(await sideways()).toBe(false)
})
