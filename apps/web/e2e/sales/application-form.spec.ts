import type { Browser, Page } from '@playwright/test'
import { releaseFlags } from '../support/fixtures'
import { api, expect, type SalesFixture, test } from '../support/sales'

// J-SAL-12 (Sales slice 4 PR 2): the public application form in a real browser. Without
// JavaScript the long form posts (Chrome sends `Origin: null` unless the page's referrer policy
// lets it name the origin) and lands on a thank-you a refresh can't send again. With the script,
// the visible "Take or choose a photo" button opens the phone's picker.

test.setTimeout(120_000)

const VG = 'Victoria Gardens Phase 2'

/** Grace sends a link on Victoria Gardens Phase 2; its path, `/apply/<token>`. */
async function sendLink(
  fixture: SalesFixture,
  signIn: (role: 'sales') => Promise<Page>,
): Promise<string> {
  const projectId = fixture.projects[VG]
  if (!projectId) throw new Error(`${VG} is missing`)
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  const sent = await api<{ url: string }>(grace, 'sales/applications/send', {
    projectId,
    prospect: { name: 'Adaeze Okonkwo' },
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
    if (draw) {
      draw.fillStyle = '#7a8f6b'
      draw.fillRect(0, 0, 320, 200)
    }
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9))
    const bytes = new Uint8Array(await (blob ?? new Blob()).arrayBuffer())
    let text = ''
    for (const b of bytes) text += String.fromCharCode(b)
    return btoa(text)
  })
  await maker.close()
  return Buffer.from(base64, 'base64')
}

test('without JavaScript the form submits, and refreshing the thank-you sends nothing again', async ({
  fixture,
  signIn,
  browser,
}) => {
  const path = await sendLink(fixture, signIn)
  const photo = await jpeg(browser)
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  const opened = await page.goto(path)
  expect(opened?.status()).toBe(200)
  expect(opened?.headers()['referrer-policy']).toBe('same-origin')

  const field = (name: string) => page.locator(`[name="${name}"]`)
  await page.locator('input[name="kind"][value="individual"]').check()
  await field('name').fill('Adaeze Okonkwo')
  await field('phone').fill('8031234567')
  await field('address').fill('14 Admiralty Way, Lekki Phase 1, Lagos')
  await page.locator('input[name="idType"][value="nin"]').check()
  await field('idNumber').fill('70123456789')
  await field('idScanFile').setInputFiles({
    name: 'nin.jpg',
    mimeType: 'image/jpeg',
    buffer: photo,
  })
  await field('occupation').fill('Architect')
  await field('sourceOfFunds').selectOption('employment')
  await page.locator('input[name="pep"][value="no"]').check()
  await field('declarationConfirmed').check()
  await field('declarationName').fill('Adaeze Okonkwo')

  const [posted] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Submit application' }).click(),
  ])
  // A 303 to the thank-you (Chrome posted with its Origin; a 403 here is the bug this guards).
  // On a refusal the message names what the page said, so a failure reads at a glance.
  const said =
    posted.status() === 303 ? '' : (await page.locator('.sum, .note').allTextContents()).join(' | ')
  expect(posted.status(), said).toBe(303)
  await expect(page).toHaveURL(new RegExp(`${path}/thanks$`))
  await expect(page.getByRole('heading', { name: 'Thank you, Adaeze.' })).toBeVisible()
  await expect(page.getByText(/Your reference is APP-\d+/)).toBeVisible()

  // A refresh reads the thank-you again with a GET: no "resubmit the form?" and no second POST.
  const posts: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url())
  })
  const again = await page.reload()
  expect(again?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Thank you, Adaeze.' })).toBeVisible()
  expect(posts).toEqual([])

  // The form itself is used now.
  await page.goto(path)
  await expect(page.getByText(/already been used or has expired/)).toBeVisible()
  await context.close()
})

test('with JavaScript the visible photo button opens the picker, then gives way to Change photo', async ({
  fixture,
  signIn,
  browser,
}) => {
  const path = await sendLink(fixture, signIn)
  const photo = await jpeg(browser)
  const context = await browser.newContext({ ...test.info().project.use })
  const page = await context.newPage()
  await page.goto(path)
  // Step 1, then on to step 2 (the ID).
  await page.locator('input[name="kind"][value="individual"]').check()
  await page.locator('#name').fill('Adaeze Okonkwo')
  await page.locator('#phone').fill('8031234567')
  await page.locator('#address').fill('14 Admiralty Way, Lekki Phase 1, Lagos')
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.locator('#step-2 > legend')).toBeFocused()

  const take = page.getByText('Take or choose a photo')
  await expect(take).toBeVisible()
  // A real click where the button is drawn: the file input over it must take it.
  await take.scrollIntoViewIfNeeded()
  const box = await take.boundingBox()
  if (!box) throw new Error('the photo button has no box')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.mouse.click(box.x + box.width / 2, box.y + box.height / 2),
  ])
  await chooser.setFiles({ name: 'nin.jpg', mimeType: 'image/jpeg', buffer: photo })
  const change = page.getByRole('button', { name: 'Change photo' })
  await expect(change).toBeVisible()
  await expect(take).toBeHidden()
  // Change photo opens the picker too.
  const [second] = await Promise.all([page.waitForEvent('filechooser'), change.click()])
  expect(second.isMultiple()).toBe(false)
  await context.close()
})
