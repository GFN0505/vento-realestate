import { expect, type Page, test } from '@playwright/test'
import {
  adminOrigin,
  DASHBOARD_URL,
  STAFF_LABEL,
  signInAsStaff,
  webOrigin,
} from '../support/console'
import { createMemberFixture, createSuperAdminFixture } from '../support/fixtures'
import { newestEmail } from '../support/mailbox'
import { enterPassword, HOME_GREETING } from '../support/sign-in'
import { totpCode } from '../support/totp'

// The console on its own host (decision 0067): each app is its own front door. Pages here run on
// the admin host (the project's baseURL); customer steps name the web origin.

const NOT_FOUND = "We can't find that page"
const WRONG_PASSWORD = 'Invalid email or password'

/** Records every JavaScript response body, to prove what the browser was (not) sent. */
function recordScripts(page: Page) {
  const bodies: { url: string; text: string }[] = []
  page.on('response', async (response) => {
    const type = response.headers()['content-type'] ?? ''
    if (!/javascript|ecmascript/.test(type)) return
    bodies.push({ url: response.url(), text: await response.text().catch(() => '') })
  })
  return bodies
}
const leaked = (bodies: { url: string; text: string }[]) =>
  bodies.filter((s) => s.text.includes(STAFF_LABEL)).map((s) => s.url)

/** Signs in on the customer host with a code and waits for Home. */
async function signInOnWeb(
  page: Page,
  member: { email: string; password: string; totpSecret: string },
) {
  await page.goto(`${webOrigin()}/sign-in`)
  await enterPassword(page, member.email, member.password)
  await expect(page.getByRole('heading', { name: 'Two-step check' })).toBeVisible()
  await page.getByLabel('6-digit code').fill(totpCode(member.totpSecret))
  await expect(page.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
}

test.describe('the customer host has no console', () => {
  test('a customer gets the ordinary 404 at /console, and no console code is sent', async ({
    page,
  }) => {
    await signInOnWeb(page, createMemberFixture())
    const scripts = recordScripts(page)

    await page.goto(`${webOrigin()}/console`)

    await expect(page.getByRole('heading', { name: NOT_FOUND })).toBeVisible()
    await expect(page.getByText(STAFF_LABEL)).toHaveCount(0)
    await page.goto(`${webOrigin()}/console/releases`)
    await expect(page.getByRole('heading', { name: NOT_FOUND })).toBeVisible()
    expect(scripts.length).toBeGreaterThan(0)
    expect(leaked(scripts)).toEqual([])
  })

  test('a signed-out visitor gets the 404 at /console, not a sign-in page', async ({ page }) => {
    const scripts = recordScripts(page)

    await page.goto(`${webOrigin()}/console`)

    await expect(page.getByRole('heading', { name: NOT_FOUND })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Sign in' })).toHaveCount(0)
    expect(leaked(scripts)).toEqual([])
  })

  test('a console procedure on the customer host answers that no such route exists', async ({
    request,
  }) => {
    const res = await request.post(`${webOrigin()}/rpc/console/access/status`, {
      headers: { origin: webOrigin(), 'content-type': 'application/json' },
      data: {},
    })

    expect(res.status()).toBe(404)
  })
})

test.describe('the staff front door', () => {
  test('says it is for staff, with no sign-up link and no Terms', async ({ page, isMobile }) => {
    await page.goto('/sign-in')

    await expect(page.getByText('For Vento Real Estate staff.')).toBeVisible()
    if (!isMobile) await expect(page.getByText('Vento Real Estate staff').first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'Create an account' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Terms' })).toHaveCount(0)
    await expect(page).toHaveTitle('Sign in · Vento Real Estate staff')
  })

  test("a staff session lives in the console's own cookie, never the customer app's", async ({
    page,
    context,
  }) => {
    await signInAsStaff(page, createSuperAdminFixture())
    await expect(page).toHaveURL(DASHBOARD_URL)

    const names = (await context.cookies(adminOrigin())).map((c) => c.name)

    expect(names).toContain('vento_console.session_token')
    expect(names).not.toContain('vento.session_token')
  })

  test('a wrong password gets the usual answer at either door, so it reveals no kind', async ({
    page,
  }) => {
    const staff = createSuperAdminFixture()
    const customer = createMemberFixture()

    await page.goto(`${webOrigin()}/sign-in`)
    await enterPassword(page, staff.email, 'Not-the-password-1!')
    await expect(page.getByRole('alert').filter({ hasText: WRONG_PASSWORD })).toBeVisible()

    await page.goto('/sign-in')
    await enterPassword(page, customer.email, 'Not-the-password-1!')
    await expect(page.getByRole('alert').filter({ hasText: WRONG_PASSWORD })).toBeVisible()
  })
})

test.describe('the wrong door, after a correct password', () => {
  test('staff at the customer sign-in are pointed to the admin address and signed nothing in', async ({
    page,
    context,
  }) => {
    const staff = createSuperAdminFixture()
    await page.goto(`${webOrigin()}/sign-in`)
    await enterPassword(page, staff.email, staff.password)

    const alert = page.getByRole('alert').filter({
      hasText: 'This is a Vento Real Estate staff account. Sign in on the staff sign-in.',
    })
    await expect(alert).toBeVisible()
    await expect(page.getByRole('link', { name: 'Create an account' })).toHaveCount(0)
    await alert.getByRole('link', { name: 'Go to staff sign-in' }).click()
    await expect(page).toHaveURL(new RegExp(`^${adminOrigin()}/sign-in\\?email=`))
    await expect(page.getByLabel('Work email')).toHaveValue(staff.email)
    await expect(page.getByRole('heading', { name: 'Two-step check' })).toHaveCount(0)
    const names = (await context.cookies(webOrigin())).map((c) => c.name)
    expect(names).not.toContain('vento.session_token')
  })

  test('a customer at the staff sign-in is pointed to the customer address', async ({ page }) => {
    const customer = createMemberFixture()
    await page.goto('/sign-in')
    await enterPassword(page, customer.email, customer.password)

    const alert = page.getByRole('alert').filter({
      hasText: 'This is a Vento Real Estate customer account. Sign in on the customer sign-in.',
    })
    await expect(alert).toBeVisible()
    await expect(alert.getByRole('link', { name: 'Go to customer sign-in' })).toHaveAttribute(
      'href',
      `${webOrigin()}/sign-in?email=${encodeURIComponent(customer.email)}`,
    )
    await page.goto('/')
    await expect(page).toHaveURL(/\/sign-in/)
  })
})

test.describe('staff email links', () => {
  test('a password reset emails an admin-host link that works end to end', async ({ page }) => {
    const staff = createSuperAdminFixture()
    await page.goto('/forgot-password')
    await page.getByLabel(/email/i).fill(staff.email)
    await page.getByRole('button', { name: 'Send reset link' }).click()
    await expect(page.getByText('Check your email.')).toBeVisible()

    // Better Auth's own link on the admin host checks the token, then sends the browser on to
    // that host's reset page.
    const mail = await newestEmail(staff.email, 'reset_password')
    const link = new URL(mail.text.match(/https?:\/\/\S+/)?.[0] ?? '')
    expect(link.origin).toBe(adminOrigin())
    await page.goto(link.href)
    await expect(page).toHaveURL(new RegExp(`^${adminOrigin()}/reset-password\\?token=`))
    await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible()

    // The new password works at the staff door, and the console opens after the code.
    const newPassword = 'Lekki-staff-2027!'
    await page.getByLabel('New password', { exact: true }).fill(newPassword)
    await page.getByLabel('Confirm password').fill(newPassword)
    await page.getByRole('button', { name: 'Save and sign in' }).click()
    await expect(page).toHaveURL(new RegExp(`^${adminOrigin()}/sign-in`))
    await enterPassword(page, staff.email, newPassword)
    await expect(page.getByRole('heading', { name: 'Two-step check' })).toBeVisible()
    await page.getByLabel('6-digit code').fill(totpCode(staff.totpSecret))
    await expect(page).toHaveURL(DASHBOARD_URL)
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  })
})
