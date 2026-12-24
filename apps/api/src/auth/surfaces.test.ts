import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { accountUrl, consoleUrl } from '@/auth/hooks/deps'
import { db } from '@/db/client'
import { passkeys, platformAuditEvents, sessions } from '@/db/schema'
import { env } from '@/env'
import { originFor, type Surface } from '@/lib/surface'
import { browser, linkFromEmail, testApp, totpFromUri } from '@/test/auth-client'
import { countingDb } from '@/test/counting-db'
import { uniqueEmail, withRollback } from '@/test/db'
import {
  createOrganization,
  createStaffAccount,
  createSuperAdmin,
  createUser,
  TEST_PASSWORD,
  type TestUser,
} from '@/test/factories'
import { joinAsStaff, signIn, signUp } from '@/test/flows'
import { clientAs, consoleClientAs } from '@/test/router-client'
import { softAuthenticator } from '@/test/soft-authenticator'

// Two front doors over one identity store (decision 0067, console-own-app plan §7, §11): each
// surface has its own Better Auth instance, cookies, origin and router, and from the cutover an
// account works only at its own kind's door. These commit, so each makes its own people.

type App = ReturnType<typeof testApp>['app']
type Browser = ReturnType<typeof browser>

const at = (app: App, surface: Surface) => browser(app, undefined, { surface })

const customer = () => createUser(db, { password: TEST_PASSWORD })
// No two-step, so a correct password makes a session at once.
const staff = () => createStaffAccount(db, { twoFactorEnabled: false })

async function liveSessions(user: TestUser): Promise<number> {
  return (await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, user.id)))
    .length
}

/** The same cookies, sent from another host (as a sibling host, or localhost on another port). */
function carry(from: Browser, to: Browser): Browser {
  for (const [name, value] of from.jar) to.jar.set(name, value)
  return to
}

async function wrongSurfaceEvents(user: { id: string }) {
  const rows = await db
    .select({ metadata: platformAuditEvents.metadata })
    .from(platformAuditEvents)
    .where(
      and(
        eq(platformAuditEvents.action, 'auth.wrong_surface'),
        eq(platformAuditEvents.targetKey, user.id),
      ),
    )
  return rows.map((row) => row.metadata)
}

const plainNotFound = {
  code: 'NOT_FOUND',
  message: "We couldn't find that. It may have been removed.",
}

const cookieNames = (b: Browser) => [...b.jar.keys()].filter((n) => n.endsWith('.session_token'))

describe('two Better Auth instances', () => {
  it('names the session cookie after the surface', async () => {
    const { app } = testApp()
    const person = await customer()
    const onApp = at(app, 'app')
    expect((await signIn(onApp, person.email)).status).toBe(200)
    expect(cookieNames(onApp)).toEqual(['vento.session_token'])

    const admin = await staff()
    const onConsole = at(app, 'console')
    expect((await signIn(onConsole, admin.email)).status).toBe(200)
    expect(cookieNames(onConsole)).toEqual(['vento_console.session_token'])
  })

  // Better Auth skips its own origin check under test (isTest()), so the settings are checked.
  it('trusts only its own origin and binds passkeys to its own host', () => {
    const { auth, consoleAuth } = testApp()
    expect(auth.options.baseURL).toBe(originFor('app'))
    expect(auth.options.trustedOrigins).toEqual([originFor('app')])
    expect(consoleAuth.options.baseURL).toBe(originFor('console'))
    expect(consoleAuth.options.trustedOrigins).toEqual([originFor('console')])
    const passkeyOrigin = (a: typeof auth) =>
      (
        a.options.plugins?.find((p) => p.id === 'passkey') as
          | { options?: { origin?: string } }
          | undefined
      )?.options?.origin
    expect(passkeyOrigin(auth)).toBe(originFor('app'))
    expect(passkeyOrigin(consoleAuth)).toBe(originFor('console'))
  })

  // Cookies on localhost ignore ports, so in development both hosts see both cookies (risk 6).
  it('never reads a console cookie as an app session, nor the reverse', async () => {
    const { app } = testApp()
    const admin = await staff()
    const onConsole = at(app, 'console')
    await signIn(onConsole, admin.email)
    const consoleOnApp = carry(onConsole, at(app, 'app'))
    expect((await consoleOnApp.authGet('/get-session')).json).toBeNull()
    expect((await consoleOnApp.rpc('account/me')).status).toBe(401)
    expect((await onConsole.rpc('account/me')).status).toBe(200)

    const person = await customer()
    const onApp = at(app, 'app')
    await signIn(onApp, person.email)
    const appOnConsole = carry(onApp, at(app, 'console'))
    expect((await appOnConsole.authGet('/get-session')).json).toBeNull()
    expect((await appOnConsole.rpc('account/me')).status).toBe(401)
  })
})

describe('the console surface', () => {
  it('serves the console and the personal procedures, and no customer procedure', async () => {
    const { app } = testApp()
    const admin = await staff()
    const b = at(app, 'console')
    await signIn(b, admin.email)
    expect((await b.rpc('console/access/status')).status).toBe(200)
    expect((await b.rpc('account/me')).status).toBe(200)
    expect((await b.rpc('account/sessions/list', {})).status).toBe(200)
    expect((await b.rpc('organization/get')).status).toBe(404)
    expect((await b.rpc('onboarding/createOrganization', { name: 'X' })).status).toBe(404)
  })

  it("checks CSRF against the admin host's own origin", async () => {
    const { app } = testApp()
    const rpc = (surface: Surface, headers: Record<string, string>) =>
      app.request('/rpc/health/check', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: new URL(originFor(surface)).host,
          ...headers,
        },
        body: '{}',
      })
    expect((await rpc('console', { origin: originFor('console') })).status).toBe(200)
    expect((await rpc('console', { origin: originFor('app') })).status).toBe(403)
    expect((await rpc('console', { 'sec-fetch-site': 'same-site' })).status).toBe(403)
    expect((await rpc('app', { origin: originFor('console') })).status).toBe(403)
    expect((await rpc('app', { origin: originFor('app') })).status).toBe(200)
  })

  it.each(['/p/abc', '/apply/abc', '/apply/abc/thanks'])(
    "doesn't serve the buyers' page %s",
    async (path) => {
      const { app } = testApp()
      const res = await app.request(path, { headers: { host: new URL(originFor('console')).host } })
      expect(res.status).toBe(404)
      expect(await res.text()).toBe('404 Not Found')
    },
  )

  it('still serves the console on the app host during the transition', async () => {
    const { app } = testApp({ consoleOnAdminHost: false })
    const admin = await staff()
    const b = at(app, 'app')
    expect((await signIn(b, admin.email)).status).toBe(200)
    expect((await b.rpc('console/access/status')).status).toBe(200)
  })
})

describe('wrong door at sign-in, with the switch on', () => {
  it('sends a staff account to the admin host after a correct password', async () => {
    const { app } = testApp({ consoleOnAdminHost: true })
    const admin = await staff()
    const b = at(app, 'app')
    const res = await signIn(b, admin.email)
    expect(res.status).toBe(403)
    expect(res.json).toEqual({
      code: 'STAFF_ACCOUNT_ELSEWHERE',
      message: `This is a Vento Real Estate staff account. Sign in at ${new URL(env.ADMIN_ORIGIN).host}.`,
      signInAt: originFor('console'),
    })
    expect(await liveSessions(admin)).toBe(0)
    expect(cookieNames(b)).toEqual([])
    expect(await wrongSurfaceEvents(admin)).toEqual([{ surface: 'app', method: 'password' }])
  })

  it('refuses at the two-step code a sign-in that began before the switch', async () => {
    const off = testApp({ consoleOnAdminHost: false })
    const on = testApp({ consoleOnAdminHost: true })
    const { email, userId, totpURI } = await joinAsStaff(at(off.app, 'app'))
    const started = at(off.app, 'app')
    expect((await signIn(started, email)).json).toMatchObject({ twoFactorRedirect: true })
    const b = carry(started, at(on.app, 'app'))
    const before = await liveSessions({ id: userId } as TestUser)
    const res = await b.auth('/two-factor/verify-totp', { code: totpFromUri(totpURI) })
    expect(res.status).toBe(403)
    expect(res.json.code).toBe('STAFF_ACCOUNT_ELSEWHERE')
    expect(cookieNames(b)).toEqual([])
    // No new session: only the sign-up's own, from before.
    expect(await liveSessions({ id: userId } as TestUser)).toBe(before)
    expect(await wrongSurfaceEvents({ id: userId })).toEqual([{ surface: 'app', method: 'totp' }])
  })

  it('refuses staff with two-step on at the password, before the code', async () => {
    const { app } = testApp({ consoleOnAdminHost: true })
    const admin = await createStaffAccount(db)
    const res = await signIn(at(app, 'app'), admin.email)
    expect(res.json.code).toBe('STAFF_ACCOUNT_ELSEWHERE')
    expect(res.json.twoFactorRedirect).toBeUndefined()
  })

  it('sends a customer account to the web app', async () => {
    const { app } = testApp({ consoleOnAdminHost: true })
    const person = await customer()
    const res = await signIn(at(app, 'console'), person.email)
    expect(res.status).toBe(403)
    expect(res.json).toMatchObject({
      code: 'CUSTOMER_ACCOUNT_ELSEWHERE',
      signInAt: originFor('app'),
    })
    expect(await liveSessions(person)).toBe(0)
  })

  it('gives a wrong password the usual answer on either door, so it reveals no kind', async () => {
    const { app } = testApp({ consoleOnAdminHost: true })
    const admin = await staff()
    const person = await customer()
    const wrong = 'Wrong-password-99'
    for (const [surface, email] of [
      ['app', admin.email],
      ['console', person.email],
    ] as const) {
      const res = await signIn(at(app, surface), email, wrong)
      expect(res.status).toBe(401)
      expect(res.json.code).toBe('INVALID_EMAIL_OR_PASSWORD')
    }
  })

  it('lets each kind in at its own door', async () => {
    const { app } = testApp({ consoleOnAdminHost: true })
    expect((await signIn(at(app, 'console'), (await staff()).email)).status).toBe(200)
    expect((await signIn(at(app, 'app'), (await customer()).email)).status).toBe(200)
  })

  it('refuses a passkey sign-in at the wrong door the same way', async () => {
    const { app } = testApp({ consoleOnAdminHost: true })
    const org = await createOrganization(db)
    const key = softAuthenticator(env.ADMIN_ORIGIN)
    await db.insert(passkeys).values({
      userId: org.owner.id,
      name: 'MacBook',
      publicKey: key.publicKey,
      credentialID: key.credentialId,
      counter: 0,
      deviceType: 'multiDevice',
      backedUp: true,
      transports: 'internal',
    })
    const b = at(app, 'console')
    const options = await b.authGet('/passkey/generate-authenticate-options')
    const res = await b.auth('/passkey/verify-authentication', {
      response: key.signIn(options.json as { challenge: string }),
    })
    expect(res.status).toBe(403)
    expect(res.json.code).toBe('CUSTOMER_ACCOUNT_ELSEWHERE')
    expect(await liveSessions(org.owner)).toBe(0)
  })
})

describe('the switch off (until the cutover)', () => {
  it('lets staff sign in on the app host and customers on the admin host, as today', async () => {
    const { app } = testApp({ consoleOnAdminHost: false })
    expect((await signIn(at(app, 'app'), (await staff()).email)).status).toBe(200)
    expect((await signIn(at(app, 'console'), (await customer()).email)).status).toBe(200)
  })
})

describe('a session of the wrong kind', () => {
  it('reads as no session on /api/auth with the switch on, but can still sign out', async () => {
    const off = testApp({ consoleOnAdminHost: false })
    const on = testApp({ consoleOnAdminHost: true })
    const admin = await staff()
    const signedIn = at(off.app, 'app')
    await signIn(signedIn, admin.email)
    const b = carry(signedIn, at(on.app, 'app'))
    expect((await b.authGet('/get-session')).json).toBeNull()
    expect((await b.rpc('account/me')).status).toBe(401)
    expect((await b.auth('/sign-out')).status).toBe(200)
    expect(await liveSessions(admin)).toBe(0)
  })

  it('is UNAUTHORIZED from authed with the switch on, and goes ahead with it off', () =>
    withRollback(async (tx) => {
      const admin = await createSuperAdmin(tx)
      const org = await createOrganization(tx)
      const staffOnApp = (consoleOnAdminHost: boolean) =>
        clientAs(tx, admin, { surface: 'app', consoleOnAdminHost }).client.account.me()
      const customerOnConsole = (consoleOnAdminHost: boolean) =>
        clientAs(tx, org.owner, { surface: 'console', consoleOnAdminHost }).client.account.me()
      await expect(staffOnApp(true)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
      await expect(customerOnConsole(true)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
      await expect(staffOnApp(false)).resolves.toBeDefined()
      await expect(customerOnConsole(false)).resolves.toBeDefined()
    }))
})

describe('console procedures off the console surface', () => {
  // Staff off the console are already UNAUTHORIZED (the kind rule); this is the next wall.
  it('are a plain NOT_FOUND on the app surface with the switch on, before any read', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const status = (consoleOnAdminHost: boolean) => {
        const counted = countingDb(tx)
        const { client } = consoleClientAs(counted.db, org.owner, {
          surface: 'app',
          consoleOnAdminHost,
        })
        return { call: client.console.access.status(), calls: counted.calls }
      }
      const on = status(true)
      await expect(on.call).rejects.toMatchObject(plainNotFound)
      expect(on.calls).toEqual([])
      const off = status(false)
      await expect(off.call).rejects.toMatchObject(plainNotFound)
      expect(off.calls).toEqual(['select'])
    }))

  it('answer a super-admin on the console surface with the switch on', () =>
    withRollback(async (tx) => {
      const admin = await createSuperAdmin(tx)
      const { client } = consoleClientAs(tx, admin, { consoleOnAdminHost: true })
      await expect(client.console.access.status()).resolves.toMatchObject({ window: 'open' })
    }))
})

describe('staff links', () => {
  it("point at the web app's console pages until the cutover", () => {
    expect(consoleUrl('/activity', false)).toBe(new URL('/console/activity', env.WEB_ORIGIN).href)
    expect(consoleUrl('/account', false)).toBe(new URL('/console/account', env.WEB_ORIGIN).href)
    expect(consoleUrl('/staff-invitation/t0k', false)).toBe(
      new URL('/staff-invitation/t0k', env.WEB_ORIGIN).href,
    )
    expect(consoleUrl('/forgot-password', false)).toBe(
      new URL('/forgot-password', env.WEB_ORIGIN).href,
    )
  })

  it('point at the admin host after it', () => {
    expect(consoleUrl('/activity', true)).toBe(new URL('/activity', env.ADMIN_ORIGIN).href)
    expect(consoleUrl('/staff-invitation/t0k', true)).toBe(
      new URL('/staff-invitation/t0k', env.ADMIN_ORIGIN).href,
    )
  })

  it("send staff to the console's My account and customers to My security", () => {
    const staffer = { accountKind: 'staff' } as const
    const person = { accountKind: 'customer' } as const
    expect(accountUrl(staffer, '/settings/security', true)).toBe(
      new URL('/account', env.ADMIN_ORIGIN).href,
    )
    expect(accountUrl(staffer, '/forgot-password', true)).toBe(
      new URL('/forgot-password', env.ADMIN_ORIGIN).href,
    )
    expect(accountUrl(person, '/settings/security', true)).toBe(
      new URL('/settings/security', env.WEB_ORIGIN).href,
    )
  })
})

describe('what the console instance never does', () => {
  it('has no sign-up and no verification resend; the app keeps both', async () => {
    const { app } = testApp()
    const email = uniqueEmail('door')
    expect((await signUp(at(app, 'console'), email)).status).toBe(404)
    expect((await at(app, 'console').auth('/send-verification-email', { email })).status).toBe(404)
    expect((await signUp(at(app, 'app'), email)).status).toBe(200)
  })
})

describe('password links per surface, with the switch on', () => {
  const ask = (app: App, surface: Surface, email: string) =>
    at(app, surface).auth('/request-password-reset', { email, redirectTo: '/reset-password' })
  const links = (mailer: ReturnType<typeof testApp>['mailer'], email: string) =>
    mailer.to(email).filter((m) => m.tag === 'reset_password').length

  it("sends a link only from the person's own door, with the same answer either way", async () => {
    const { app, mailer } = testApp({ consoleOnAdminHost: true })
    const admin = await staff()
    const person = await customer()
    const refusedStaff = await ask(app, 'app', admin.email)
    const refusedCustomer = await ask(app, 'console', person.email)
    expect(links(mailer, admin.email)).toBe(0)
    expect(links(mailer, person.email)).toBe(0)
    const sentStaff = await ask(app, 'console', admin.email)
    const sentCustomer = await ask(app, 'app', person.email)
    expect([refusedStaff.json, refusedCustomer.json]).toEqual([sentStaff.json, sentCustomer.json])
    expect(new URL(linkFromEmail(mailer, admin.email, 'reset_password')).origin).toBe(
      originFor('console'),
    )
    expect(new URL(linkFromEmail(mailer, person.email, 'reset_password')).origin).toBe(
      originFor('app'),
    )
  })

  it('still sends a staff link from the customer page with the switch off', async () => {
    const { app, mailer } = testApp({ consoleOnAdminHost: false })
    const admin = await staff()
    await ask(app, 'app', admin.email)
    expect(links(mailer, admin.email)).toBe(1)
  })
})

describe('rate limits', () => {
  // Better Auth keeps its memory counters per process, keyed by IP and path, not per instance.
  it('share one budget between the two hosts', async () => {
    const { app } = testApp({ rateLimit: true })
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) {
      const surface = i % 2 === 0 ? 'app' : 'console'
      const res = await signIn(at(app, surface), uniqueEmail('limit'), 'Wrong-password-99')
      statuses.push(res.status)
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true)
    expect(statuses[10]).toBe(429)
  })
})
