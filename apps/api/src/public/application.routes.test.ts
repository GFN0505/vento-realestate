import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import { auditEvents, brandings, organizationOverrides } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { logger } from '@/lib/logger'
import { createRateLimiter } from '@/lib/rate-limit'
import { createSemaphore } from '@/lib/semaphore'
import { VENTO_MARK } from '@/modules/sales/price-sheet.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'
import { throwingDb } from '@/test/throwing-db'
import { ADAEZE, publicWorld } from './application.test-world'
import { loggedPath } from './price-sheet.routes'

// The public application form over HTTP (decision 0046, plan §5 and §12 "Public route"): the
// page, its prefill and logo, the dead-link pages, the limits before any read, the Origin check,
// the body limit, the headers on every answer, and no cookie.

const CSP =
  /^default-src 'none'; script-src 'self'; style-src 'nonce-[A-Za-z0-9+/=]+'; img-src 'self' blob:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'$/

function expectGuardHeaders(res: Response) {
  expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(res.headers.get('referrer-policy')).toBe('no-referrer')
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  expect(res.headers.get('content-security-policy')).toMatch(CSP)
  expect(res.headers.get('set-cookie')).toBeNull()
}

/** The page with this request's nonce taken out, so two answers compare. */
const page = async (res: Response) =>
  (await res.text()).replace(/nonce-[^;']+|nonce="[^"]*"/g, 'nonce')

afterEach(() => {
  vi.restoreAllMocks()
})

describe('GET /apply/:token', () => {
  it('draws the form: 200, the headers, the script, the company, no prefill, no Vento mark', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const res = await w.app.request(`/apply/${w.token}`)
      expect(res.status).toBe(200)
      expectGuardHeaders(res)
      const html = await res.text()
      expect(html).toContain(`<title>${w.victoria.name} · Application to buy</title>`)
      expect(html).toContain('<meta name="robots" content="noindex,nofollow">')
      expect(html).toContain('<script src="/apply.js"></script>')
      expect(html).toContain('Victoria Gardens Phase 2')
      expect(html).toContain('name="website"')
      // The agent typed Tolu Adebayo and a phone: only /prefill hands them to the script.
      expect(html).not.toContain('Tolu')
      expect(html).not.toContain('8031234567')
      expect(html).not.toContain('/prefill')
      for (const word of VENTO_MARK) expect(html).not.toContain(word)
      const { link } = await w.stored()
      expect(link?.openedAt).not.toBeNull()
      expect(link?.formSnapshot).toMatchObject({ version: 0 })
    }))

  it('escapes the intro and declaration and keeps them as plain text', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const { saveApplicationForm } = await import(
        '@/modules/sales/applications/form-options.service'
      )
      await saveApplicationForm(await w.ctxOf(w.org.owner), {
        entityId: w.victoria.id,
        expectedVersion: 0,
        questions: {
          nextOfKin: true,
          employer: false,
          preferredContact: false,
          heardFrom: false,
          jointApplicant: false,
        },
        intro: '<img src=x onerror=alert(1)> Visit https://evil.example',
        declaration: 'I confirm <b>all</b> of this is true and complete, signed.',
      })
      const html = await (await w.app.request(`/apply/${w.token}`)).text()
      expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
      expect(html).not.toContain('<a href="https://evil.example')
      expect(html).toContain('&lt;b&gt;all&lt;/b&gt;')
      expect(html).toContain('Next of kin: full name (optional)')
      expect(html).toContain('Step')
    }))

  it('serves the logo through the link only while it lives', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      expect((await w.app.request(`/apply/${w.token}/logo`)).status).toBe(404)
      const { createReadyFile } = await import('@/test/factories')
      const logo = await createReadyFile(tx, w.org, {
        uploadedBy: w.org.owner,
        purpose: 'brand_logo',
        attached: true,
        storage: w.storage,
      })
      await tx.insert(brandings).values({
        organizationId: w.org.id,
        logoFileId: logo.id,
        primaryColour: '#14532D',
        updatedByUserId: w.org.owner.id,
      })
      expect(await (await w.app.request(`/apply/${w.token}`)).text()).toContain(
        `src="/apply/${w.token}/logo"`,
      )
      const res = await w.app.request(`/apply/${w.token}/logo`)
      expect(res.status).toBe(200)
      expectGuardHeaders(res)
    }))
})

describe('GET /apply/:token/prefill', () => {
  it('hands the script the name and phone, split for the select, and stops once used', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const res = await w.app.request(`/apply/${w.token}/prefill`)
      expect(res.status).toBe(200)
      expectGuardHeaders(res)
      expect(await res.json()).toEqual({
        name: 'Tolu Adebayo',
        phoneCode: '234',
        phone: '8031234567',
      })
      expect((await w.post()).status).toBe(200)
      const after = await w.app.request(`/apply/${w.token}/prefill`)
      expect(after.status).toBe(404)
      expect(await after.json()).toEqual({ status: 'gone' })
    }))
})

describe('dead links', () => {
  it('reads the same for used, withdrawn and feature-off links, naming the company only', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const unknown = await w.app.request('/apply/AAAAAAAAAAAAAAAAAAAAAA')
      expect(unknown.status).toBe(404)
      expectGuardHeaders(unknown)
      const neutral = await page(unknown)
      expect(neutral).toContain('Ask the developer for a new one.')
      expect(neutral).not.toContain(w.victoria.name)
      expect(await page(await w.app.request('/apply/short'))).toBe(neutral)
      expect(await page(await w.app.request(`/apply/${w.token}/other`))).toBe(neutral)

      await setOverride(tx, w.org, { kind: 'release', key: 'sales.applications', enabled: false })
      const off = await w.app.request(`/apply/${w.token}`)
      expect(off.status).toBe(404)
      const named = await page(off)
      expect(named).toContain(`Ask ${w.victoria.name} for a new one.`)
      await tx
        .delete(organizationOverrides)
        .where(eq(organizationOverrides.organizationId, w.org.id))

      await w.post()
      const used = await w.app.request(`/apply/${w.token}`)
      expect(used.status).toBe(404)
      expect(await page(used)).toBe(named)
      expect((await w.app.request(`/apply/${w.token}`, { method: 'PUT' })).status).toBe(404)
    }))

  it('names the developer’s WhatsApp on a dead link when the brand has one', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      await tx.insert(brandings).values({
        organizationId: w.org.id,
        primaryColour: '#14532D',
        whatsapp: '+2348031112222',
        updatedByUserId: w.org.owner.id,
      })
      await w.post()
      const html = await (await w.app.request(`/apply/${w.token}`)).text()
      expect(html).toContain('href="https://wa.me/2348031112222"')
      expect(html).toContain(`Message ${w.victoria.name} on WhatsApp`)
    }))
})

describe('limits and guards before any read', () => {
  it('answers the 21st view a minute from one address with 429 and the headers', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx, { limiter: createRateLimiter(true) })
      for (let i = 0; i < 20; i++) await w.app.request(`/apply/${w.token}`)
      const res = await w.app.request(`/apply/${w.token}`)
      expect(res.status).toBe(429)
      expect(res.headers.get('retry-after')).toBe('60')
      expectGuardHeaders(res)
    }))

  it('refuses the 6th submit a minute from one address before reading anything', async () => {
    const limiter = createRateLimiter(true)
    for (let i = 0; i < 5; i++) limiter.hit('a:submit:ip:unknown', 5)
    const app = createApp({
      db: throwingDb() as Parameters<typeof createApp>[0]['db'],
      auth: {} as Auth,
      mailer: createMemoryTransport(),
      storage: createMemoryStorage(),
      rateLimiter: limiter,
    })
    const res = await app.request('/apply/AAAAAAAAAAAAAAAAAAAAAA', {
      method: 'POST',
      body: new FormData(),
      headers: { accept: 'application/json' },
    })
    expect(res.status).toBe(429)
    expect(await res.json()).toMatchObject({ status: 'limited' })
  })

  it('refuses a cross-origin POST and a body over 21 MB, and a full set of submit slots', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const cross = await w.post({ headers: { origin: 'https://evil.example' } })
      expect(cross.status).toBe(403)
      expectGuardHeaders(cross)
      const big = await w.app.request(`/apply/${w.token}`, {
        method: 'POST',
        body: new Uint8Array(22 * 1024 * 1024),
        headers: { 'content-type': 'multipart/form-data; boundary=x', accept: 'application/json' },
      })
      expect(big.status).toBe(413)
      expect(await big.json()).toMatchObject({ status: 'too_big' })
      const full = createSemaphore(0)
      const busy = await publicWorld(tx, { submitSlots: full })
      expect((await busy.post()).status).toBe(429)
      // Cross-origin, too big and no slot: nothing stored, nothing counted against the link.
      for (const world of [w, busy]) {
        expect(await world.stored()).toMatchObject({
          details: 0,
          files: 0,
          link: { refusedSubmits: 0, status: 'sent' },
        })
      }
    }))

  it('logs /apply/<redacted>, never the token', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const info = vi.spyOn(logger, 'info')
      await w.app.request(`/apply/${w.token}/prefill`)
      const lines = JSON.stringify(info.mock.calls)
      expect(lines).toContain('/apply/<redacted>/prefill')
      expect(lines).not.toContain(w.token)
      expect(loggedPath(`/apply/${w.token}`)).toBe('/apply/<redacted>')
    }))
})

describe('the audit of a submit', () => {
  it('names the form, not a person or a device, and holds no values', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      expect((await w.post({ headers: { 'user-agent': 'Opera Mini' } })).status).toBe(200)
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.application.submitted'),
          ),
        )
      expect(event?.actorName).toBe('Application form')
      expect(event?.ipMasked).toBeNull()
      expect(event?.userAgentSummary).toBeNull()
      const text = JSON.stringify(event)
      for (const value of [ADAEZE.name, ADAEZE.email, ADAEZE.idNumber, ADAEZE.address]) {
        expect(text).not.toContain(value)
      }
    }))
})
