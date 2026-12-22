import type { Page } from '@playwright/test'
import { expect, openPo, test } from '../support/procurement'

// J-PRJ-03, the receiving half (slice 4 PR 7): Halima receives goods against an approved PO from
// its page, in part and with rejections, reads the receipt sheet, and Kunle reverses one. The
// fixture's server `today` is the delivery day (never the clock): the approved PO (300 bags) and
// the partly received one (400, 150 in as GRN-0001) are both due today.

test.setTimeout(180_000)

const PHOTO = new URL('../fixtures/photos/site-gps.jpg', import.meta.url).pathname
const CEMENT = 'Cement for foundations, Block A (1)'

const accepted = (page: Page) => page.getByLabel('Accepted', { exact: true })
const rejected = (page: Page) => page.getByLabel(/^Rejected/)
const save = (page: Page) => page.getByRole('button', { name: /^Save delivery/ })

/** Adds the delivery note photo and waits until the phone has prepared it. */
async function addPhoto(page: Page) {
  await page.getByLabel('Pick photos').setInputFiles(PHOTO)
  await expect(page.getByRole('img', { name: 'Delivery note 1' })).toBeVisible()
  await expect(save(page)).toHaveText('Save delivery')
}

async function openReceive(page: Page, po: { id: string; reference: string }) {
  await openPo(page, po)
  await page.getByRole('link', { name: 'Receive goods' }).locator('visible=true').first().click()
  await expect(
    page.getByRole('heading', { name: `Receive goods · ${po.reference}`, level: 1 }),
  ).toBeVisible()
}

test('Halima receives part of an approved PO from its page and the delivery shows on the PO', async ({
  fixture,
  signIn,
}) => {
  const po = fixture.pos.approved
  const halima = await signIn('engineer')
  await openReceive(halima, po)
  await expect(halima.getByText('Ordered 300 bags · 300 left')).toBeVisible()
  await expect(accepted(halima)).toHaveValue('300')

  await accepted(halima).fill('120')
  await halima.getByLabel('Delivery note number').fill('BUA-DN-77120')
  await addPhoto(halima)
  await save(halima).click()

  await expect(halima.getByText('Delivery saved').first()).toBeVisible()
  await expect(halima).toHaveURL(new RegExp(`/purchase-orders/${po.id}`))
  const row = halima.getByRole('button', { name: /^GRN-0003/ })
  await expect(row).toContainText('120 bags accepted')
  await expect(row).toContainText('₦1,176,000')
  await expect(halima.getByText('Partly received').first()).toBeVisible()
})

test('a rejected quantity needs a reason, and "Other" needs a note, before the delivery saves', async ({
  fixture,
  signIn,
}) => {
  const halima = await signIn('engineer')
  await halima.goto(`/goods/new?po=${fixture.pos.approved.id}`)
  await expect(halima.getByRole('heading', { name: /^Receive goods/, level: 1 })).toBeVisible()
  await accepted(halima).fill('250')
  await rejected(halima).fill('50')
  await addPhoto(halima)

  await save(halima).click()
  await expect(halima.getByText('Say why it was rejected.')).toBeVisible()

  await halima.getByRole('button', { name: 'Other', exact: true }).click()
  await save(halima).click()
  await expect(halima.getByText('Say what was wrong.')).toBeVisible()

  await halima.getByLabel('What was wrong?').fill('Bags torn open on the lorry')
  await save(halima).click()

  await expect(halima.getByText('Delivery saved').first()).toBeVisible()
  await halima.getByRole('button', { name: /^GRN-0003/ }).click()
  const sheet = halima.getByRole('dialog', { name: 'GRN-0003' })
  await expect(sheet.getByText('Accepted 250 bags')).toBeVisible()
  await expect(
    sheet.getByText('Rejected 50 bags · Other · Bags torn open on the lorry'),
  ).toBeVisible()
})

test('saving with no photo, too much, or nothing is refused with the reason and saves nothing', async ({
  fixture,
  signIn,
}) => {
  const po = fixture.pos.approved
  const halima = await signIn('engineer')
  await halima.goto(`/goods/new?po=${po.id}`)
  await expect(halima.getByRole('heading', { name: /^Receive goods/, level: 1 })).toBeVisible()

  await save(halima).click()
  await expect(halima.getByText('Add a photo of the delivery note.')).toBeVisible()

  await addPhoto(halima)
  await accepted(halima).fill('500')
  await save(halima).click()
  await expect(
    halima.getByText(
      `Only 300 bags are left on ${po.reference} for ${CEMENT}. Raise another PO for the extra.`,
    ),
  ).toBeVisible()

  await accepted(halima).fill('0')
  await save(halima).click()
  await expect(
    halima.getByText('Enter what was accepted or rejected on at least one line.'),
  ).toBeVisible()
  await expect(halima).toHaveURL(/\/goods\/new/)
  await openPo(halima, po)
  await expect(halima.getByText('Nothing delivered yet.')).toBeVisible()
})

test('the second delivery starts from what is left, and the last bags move the PO to Received', async ({
  fixture,
  signIn,
}) => {
  const po = fixture.pos.partlyReceived
  const halima = await signIn('engineer')
  await halima.goto(`/goods/new?po=${po.id}`)
  await expect(halima.getByText('Ordered 400 bags · 250 left')).toBeVisible()
  await expect(accepted(halima)).toHaveValue('250')

  await addPhoto(halima)
  await save(halima).click()

  await expect(halima.getByText('Delivery saved').first()).toBeVisible()
  await expect(halima.getByRole('button', { name: /^GRN-0003/ })).toContainText('250 bags accepted')
  await expect(halima.getByText('Received', { exact: true }).first()).toBeVisible()
  // Nothing is left on it: Receive goods is gone and the form says it isn't open.
  await expect(halima.getByRole('link', { name: 'Receive goods' })).toHaveCount(0)
  await halima.goto(`/goods/new?po=${po.id}`)
  await expect(halima.getByText("This purchase order isn't open for deliveries.")).toBeVisible()
})

test('the receipt sheet shows its values and the delivery note photo loads', async ({
  fixture,
  signIn,
}) => {
  const po = fixture.pos.partlyReceived
  const kunle = await signIn('pm')
  await openPo(kunle, po)
  await kunle.getByRole('button', { name: new RegExp(`^${po.receipt}`) }).click()

  const sheet = kunle.getByRole('dialog', { name: po.receipt })
  await expect(sheet.getByText('Received', { exact: true })).toBeVisible()
  await expect(sheet.getByText('Accepted 150 bags')).toBeVisible()
  await expect(sheet.getByText('₦1,470,000').first()).toBeVisible()
  await expect(sheet.getByText('Halima Yusuf').first()).toBeVisible()
  await expect(sheet.getByText('Recorded', { exact: false }).first()).toBeVisible()
  const photo = sheet.getByRole('img', {
    name: new RegExp(`^Delivery note 1 of 1 for ${po.receipt}`),
  })
  await expect(photo).toBeVisible()
  await expect
    .poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true)
  await expect(sheet.getByRole('link', { name: /Open full size/ })).toHaveAttribute(
    'target',
    '_blank',
  )
})

test('Reverse takes a reason, then the delivery is struck through and the PO goes back to Approved', async ({
  fixture,
  signIn,
}) => {
  const po = fixture.pos.received
  const kunle = await signIn('pm')
  await openPo(kunle, po)
  await kunle.getByRole('button', { name: new RegExp(`^${po.receipt}`) }).click()
  const sheet = kunle.getByRole('dialog', { name: po.receipt })
  await sheet.getByRole('button', { name: `More actions for ${po.receipt}` }).click()
  await kunle.getByRole('menuitem', { name: 'Reverse' }).click()

  const confirm = kunle.getByRole('alertdialog', { name: `Reverse ${po.receipt}?` })
  await confirm.getByLabel('Reason').fill('no')
  await confirm.getByRole('button', { name: 'Reverse delivery' }).click()
  await expect(confirm.getByText('Say why, e.g. entered on the wrong PO')).toBeVisible()

  await confirm.getByLabel('Reason').fill('Entered on the wrong PO')
  await confirm.getByRole('button', { name: 'Reverse delivery' }).click()

  await expect(kunle.getByText(`${po.receipt} reversed`).first()).toBeVisible()
  await expect(sheet.getByText('Reversed', { exact: true }).first()).toBeVisible()
  await expect(
    sheet.getByText(/Reversed by Kunle Ojo on .* · “Entered on the wrong PO”/),
  ).toBeVisible()
  await expect(sheet.getByText('Accepted 200 bags')).toHaveClass(/line-through/)
  await expect(sheet.getByRole('button', { name: `More actions for ${po.receipt}` })).toHaveCount(0)
  await kunle.keyboard.press('Escape')
  const row = kunle.getByRole('button', { name: new RegExp(`^${po.receipt}`) })
  await expect(row.getByText('Reversed')).toBeVisible()
  await expect(row.getByText(new RegExp(`^${po.receipt}$`))).toHaveClass(/line-through/)
  await expect(kunle.getByText('Approved · awaiting delivery')).toBeVisible()
})

test('a Viewer sees the deliveries but no Receive goods, and the receive page is refused', async ({
  fixture,
  signIn,
}) => {
  const tobi = await signIn('viewer')
  await openPo(tobi, fixture.pos.partlyReceived)
  await expect(tobi.getByRole('link', { name: 'Receive goods' })).toHaveCount(0)
  await tobi
    .getByRole('button', { name: new RegExp(`^${fixture.pos.partlyReceived.receipt}`) })
    .click()
  const sheet = tobi.getByRole('dialog', { name: fixture.pos.partlyReceived.receipt })
  await expect(sheet.getByText('Accepted 150 bags')).toBeVisible()
  await expect(sheet.getByRole('button', { name: /^More actions for/ })).toHaveCount(0)

  await tobi.goto(`/goods/new?po=${fixture.pos.approved.id}`)
  await expect(
    tobi.getByRole('heading', { name: "You don't have access to Projects" }),
  ).toBeVisible()
})

test('Finance sees the PO and its deliveries but cannot receive goods or open the receive page', async ({
  fixture,
  signIn,
}) => {
  const aisha = await signIn('finance')
  await openPo(aisha, fixture.pos.approved)
  await expect(aisha.getByRole('link', { name: 'Receive goods' })).toHaveCount(0)
  await aisha.goto(`/goods/new?po=${fixture.pos.approved.id}`)
  await expect(
    aisha.getByRole('heading', { name: "You don't have access to Projects" }),
  ).toBeVisible()
})

test('without ?po= the receive page lists the open POs and picking one opens its form', async ({
  fixture,
  signIn,
}) => {
  const halima = await signIn('engineer')
  await halima.goto('/goods/new')
  await expect(halima.getByRole('heading', { name: 'Receive goods', level: 1 })).toBeVisible()
  await expect(
    halima.getByRole('heading', { name: 'Which purchase order is this delivery for?' }),
  ).toBeVisible()
  const list = halima.getByRole('list').filter({ hasText: fixture.pos.approved.reference })
  await expect(list.getByRole('link')).toHaveCount(2)
  await expect(list.getByText('Deliver by today').first()).toBeVisible()
  // The received PO has nothing left, so it isn't offered.
  await expect(halima.getByText(fixture.pos.received.reference)).toHaveCount(0)

  await list.getByRole('link', { name: new RegExp(fixture.pos.approved.reference) }).click()
  await expect(
    halima.getByRole('heading', { name: `Receive goods · ${fixture.pos.approved.reference}` }),
  ).toBeVisible()
})

test('PM Home: the queue Receive goods and Today on site open the receive form on that PO', async ({
  fixture,
  signIn,
}) => {
  const po = fixture.pos.approved
  const kunle = await signIn('pm')
  await kunle.goto('/')
  const row = kunle
    .getByRole('list', { name: 'Your queue' })
    .getByRole('listitem')
    .filter({ hasText: `Delivery due today · ${po.reference}` })
  await row.getByRole('link', { name: /^Receive goods/ }).click()
  await expect(
    kunle.getByRole('heading', { name: `Receive goods · ${po.reference}`, level: 1 }),
  ).toBeVisible()

  await kunle.goto('/')
  const today = kunle.getByRole('list', { name: 'Deliveries due' })
  await today.getByRole('link', { name: new RegExp(po.reference) }).click()
  await expect(
    kunle.getByRole('heading', { name: `Receive goods · ${po.reference}`, level: 1 }),
  ).toBeVisible()
})

test.describe('on a 375 px phone', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('Halima saves a delivery with the sticky Save button, and the page never scrolls sideways', async ({
    fixture,
    signIn,
  }) => {
    const halima = await signIn('engineer')
    await halima.goto(`/goods/new?po=${fixture.pos.approved.id}`)
    await expect(halima.getByRole('heading', { name: /^Receive goods/, level: 1 })).toBeVisible()
    await expect(accepted(halima)).toHaveValue('300')
    const overflow = await halima.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)

    await halima.getByRole('button', { name: 'One fewer bag accepted' }).click()
    await expect(accepted(halima)).toHaveValue('299')
    await halima.getByRole('button', { name: 'One more bag accepted' }).click()
    await expect(accepted(halima)).toHaveValue('300')
    await expect(halima.getByRole('button', { name: 'One more bag accepted' })).toBeDisabled()
    await addPhoto(halima)
    await expect(save(halima)).toBeInViewport()
    await save(halima).click()

    await expect(halima.getByText('Delivery saved').first()).toBeVisible()
    await expect(halima.getByRole('button', { name: /^GRN-0003/ })).toContainText(
      '300 bags accepted',
    )
  })
})
