import { describe, expect, it } from 'vitest'
import { env } from '@/env'
import { LOCAL_ADMIN_ORIGIN, resolveAdminOrigin } from './admin-origin'
import {
  hasSessionCookie,
  kindFitsSurface,
  originFor,
  surfaceOf,
  surfaceRefuses,
  withoutSessionCookie,
} from './surface'

const ADMIN = 'https://admin.realestate.ventoerp.com'
const withHost = (host?: string) => new Headers(host === undefined ? {} : { host })

describe('surfaceOf', () => {
  it('is console for the admin host exactly', () => {
    expect(surfaceOf(withHost('admin.realestate.ventoerp.com'), ADMIN)).toBe('console')
  })

  it('ignores the case of the Host header', () => {
    expect(surfaceOf(withHost('Admin.RealEstate.VentoERP.com'), ADMIN)).toBe('console')
  })

  it('is app for the admin host on another port', () => {
    expect(surfaceOf(withHost('admin.realestate.ventoerp.com:8443'), ADMIN)).toBe('app')
    expect(surfaceOf(withHost('localhost:5173'), 'http://localhost:5174')).toBe('app')
    expect(surfaceOf(withHost('localhost:5174'), 'http://localhost:5174')).toBe('console')
  })

  it('is app for a missing, empty or unknown host', () => {
    expect(surfaceOf(withHost(), ADMIN)).toBe('app')
    expect(surfaceOf(withHost(''), ADMIN)).toBe('app')
    expect(surfaceOf(withHost('evil.example.com'), ADMIN)).toBe('app')
    expect(surfaceOf(withHost('admin.realestate.ventoerp.com.evil.com'), ADMIN)).toBe('app')
    expect(surfaceOf(withHost('realestate.ventoerp.com'), ADMIN)).toBe('app')
  })

  it('is app for the admin host with a trailing dot', () => {
    expect(surfaceOf(withHost('admin.realestate.ventoerp.com.'), ADMIN)).toBe('app')
  })

  it('never trusts X-Forwarded-Host', () => {
    const headers = new Headers({
      host: 'realestate.ventoerp.com',
      'x-forwarded-host': 'admin.realestate.ventoerp.com',
    })
    expect(surfaceOf(headers, ADMIN)).toBe('app')
  })

  it("uses ADMIN_ORIGIN's host by default", () => {
    expect(surfaceOf(withHost(new URL(env.ADMIN_ORIGIN).host))).toBe('console')
    expect(surfaceOf(withHost(new URL(env.WEB_ORIGIN).host))).toBe('app')
  })
})

describe('originFor', () => {
  it("is each surface's own configured origin", () => {
    expect(originFor('app')).toBe(new URL(env.WEB_ORIGIN).origin)
    expect(originFor('console')).toBe(new URL(env.ADMIN_ORIGIN).origin)
  })
})

describe('session cookies per surface', () => {
  it("reads only the surface's own session cookie", () => {
    const app = 'vento.session_token=a.b'
    const admin = 'vento_console.session_token=c.d'
    expect(hasSessionCookie(app, 'app')).toBe(true)
    expect(hasSessionCookie(admin, 'app')).toBe(false)
    expect(hasSessionCookie(admin, 'console')).toBe(true)
    expect(hasSessionCookie(app, 'console')).toBe(false)
    expect(hasSessionCookie('__Secure-vento_console.session_token=x', 'console')).toBe(true)
    expect(hasSessionCookie(null, 'app')).toBe(false)
  })

  it("drops only the surface's own session cookie", () => {
    const cookie = 'theme=dark; vento.session_token=a.b; vento_console.session_token=c.d'
    expect(withoutSessionCookie(cookie, 'app')).toBe('theme=dark; vento_console.session_token=c.d')
    expect(withoutSessionCookie(cookie, 'console')).toBe('theme=dark; vento.session_token=a.b')
    expect(withoutSessionCookie('__Secure-vento.session_token=a', 'app')).toBe('')
  })
})

describe('account kind and surface', () => {
  it('fits staff to the console and customers to the app', () => {
    expect(kindFitsSurface('staff', 'console')).toBe(true)
    expect(kindFitsSurface('customer', 'app')).toBe(true)
    expect(kindFitsSurface('staff', 'app')).toBe(false)
    expect(kindFitsSurface('customer', 'console')).toBe(false)
  })

  it('refuses a misfit only with the switch on', () => {
    const rule = { rule: 'kind', where: 'test', surface: 'app' } as const
    expect(surfaceRefuses({ ...rule, fits: false, enforce: true })).toBe(true)
    expect(surfaceRefuses({ ...rule, fits: false, enforce: false })).toBe(false)
    expect(surfaceRefuses({ ...rule, fits: true, enforce: true })).toBe(false)
  })
})

describe('resolveAdminOrigin', () => {
  const web = 'https://realestate.ventoerp.com'

  it('defaults to the local admin app outside production', () => {
    for (const NODE_ENV of ['development', 'test'] as const) {
      expect(resolveAdminOrigin({ NODE_ENV, WEB_ORIGIN: 'http://localhost:5173' })).toEqual({
        origin: LOCAL_ADMIN_ORIGIN,
      })
    }
  })

  it('takes a configured https origin in production', () => {
    expect(
      resolveAdminOrigin({ NODE_ENV: 'production', WEB_ORIGIN: web, ADMIN_ORIGIN: `${ADMIN}/` }),
    ).toEqual({ origin: ADMIN })
  })

  it('requires it in production, over https', () => {
    expect(resolveAdminOrigin({ NODE_ENV: 'production', WEB_ORIGIN: web })).toEqual({
      problem: 'ADMIN_ORIGIN: Required in production',
    })
    expect(
      resolveAdminOrigin({
        NODE_ENV: 'production',
        WEB_ORIGIN: web,
        ADMIN_ORIGIN: 'http://admin.realestate.ventoerp.com',
      }),
    ).toEqual({ problem: 'ADMIN_ORIGIN: Use https://' })
  })

  it("refuses the web app's host", () => {
    const sameHost = { problem: "ADMIN_ORIGIN: Use a different host from WEB_ORIGIN's" }
    expect(
      resolveAdminOrigin({
        NODE_ENV: 'development',
        WEB_ORIGIN: 'http://localhost:5174',
      }),
    ).toEqual(sameHost)
    expect(
      resolveAdminOrigin({
        NODE_ENV: 'production',
        WEB_ORIGIN: web,
        ADMIN_ORIGIN: `${web}:8443`,
      }),
    ).toEqual(sameHost)
  })
})
