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
  /^default-src 'none'; script-src 'self'; style-src 'nonce-[A-Za-z0-9+/=]+'; img-src 'self' blob: data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'$/

function expectGuardHeaders(res: Response) {
  expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(res.headers.get('referrer-policy')).toBe('same-origin')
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
      expect(html).toContain('name="hp_ref"')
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
      // Once used the logo route stops answering, so the thank-you carries the logo inline.
      const thanks = await w.follow(await w.post())
      expect(await thanks.text()).toMatch(/<img[^>]+src="data:image\/[a-z]+;base64,/)
      expect((await w.app.request(`/apply/${w.token}/logo`)).status).toBe(404)
      const fragment = await (await w.post({ json: true })).json()
      expect(fragment).toMatchObject({ status: 'gone' })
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
      expect((await w.post()).status).toBe(303)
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
  it('answers the 121st view a minute from one address with 429 and the headers', () =>
    withRollback(async (tx) => {
      const limiter = createRateLimiter(true)
      const w = await publicWorld(tx, { limiter })
      // Sized for carrier NAT; the per-link cap (120 an hour) is the main guard.
      for (let i = 0; i < 120; i++) limiter.hit('a:view:ip:unknown', 120)
      const res = await w.app.request(`/apply/${w.token}`)
      expect(res.status).toBe(429)
      expect(res.headers.get('retry-after')).toBe('60')
      expectGuardHeaders(res)
    }))

  it('refuses the 31st submit a minute from one address before reading anything', async () => {
    const limiter = createRateLimiter(true)
    for (let i = 0; i < 30; i++) limiter.hit('a:submit:ip:unknown', 30)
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
    expect(res.headers.get('retry-after')).toBe('60')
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
      // An empty first segment, other casing, the token deeper in: never in a log line.
      expect(loggedPath(`/apply//${w.token}`)).not.toContain(w.token)
      expect(loggedPath(`/APPLY/${w.token}/thanks`)).toBe('/APPLY/<redacted>/thanks')
      expect(loggedPath(`/x/${w.token}`)).toBe('/x/<redacted>')
    }))
})

describe('the audit of a submit', () => {
  it('names the form, not a person or a device, and holds no values', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      expect((await w.post({ headers: { 'user-agent': 'Opera Mini' } })).status).toBe(303)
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

describe('where a POST may come from', () => {
  const from = (w: Awaited<ReturnType<typeof publicWorld>>, headers: Record<string, string>) =>
    w.post({ json: true, headers })

  it('takes the web app’s origin, Origin: null from the same site, and a browser that sends neither', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      // Chrome with a strict referrer policy: Origin null, Sec-Fetch-Site same-origin.
      const nullSame = await from(w, { origin: 'null', 'sec-fetch-site': 'same-origin' })
      expect(nullSame.status).toBe(200)
      const other = await publicWorld(tx)
      // Old browsers and Opera Mini send neither header.
      expect((await other.post({ json: true })).status).toBe(200)
    }))

  it('refuses Origin: null from another site, a foreign origin and Sec-Fetch-Site cross-site', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      for (const headers of <Record<string, string>[]>[
        { origin: 'null', 'sec-fetch-site': 'cross-site' },
        { origin: 'null' },
        { origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' },
        { 'sec-fetch-site': 'cross-site' },
        { 'sec-fetch-site': 'same-site' },
      ]) {
        expect((await from(w, headers)).status).toBe(403)
      }
      expect(await w.stored()).toMatchObject({ details: 0, link: { refusedSubmits: 0 } })
    }))
})

/** A body that sends `first` and then nothing until `end()`. */
function stalled(first: Uint8Array) {
  let close: () => void = () => {}
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(first)
      close = () => {
        try {
          controller.close()
        } catch {
          // Already cancelled.
        }
      }
    },
  })
  return { stream, end: () => close() }
}

describe('slow and endless bodies', () => {
  it('answers 408 when the body stops arriving, and one stalled phone doesn’t block another address', () =>
    withRollback(async (tx) => {
      const { env } = await import('@/env')
      const header = env.TRUSTED_IP_HEADER
      env.TRUSTED_IP_HEADER = 'x-forwarded-for'
      try {
        // Per-address rules are on (the limiter is), with room for every count here.
        const w = await publicWorld(tx, { bodyDeadlineMs: 300, limiter: createRateLimiter(true) })
        const second = (await w.send({ name: 'Ngozi Eze' })).url.split('/apply/')[1] ?? ''
        const third = (await w.send({ name: 'Bola Ade' })).url.split('/apply/')[1] ?? ''
        const hang = (token: string) => {
          const slow = stalled(
            new TextEncoder().encode(
              '--x\r\nContent-Disposition: form-data; name="kind"\r\n\r\nindiv',
            ),
          )
          const res = w.app.request(`/apply/${token}`, {
            method: 'POST',
            body: slow.stream,
            duplex: 'half',
            headers: {
              'content-type': 'multipart/form-data; boundary=x',
              accept: 'application/json',
              'x-forwarded-for': '102.89.4.17',
            },
          } as RequestInit)
          return { res, slow }
        }
        // Two phones behind one carrier address may each be sending (two links in flight)...
        const first = hang(w.token)
        const twin = hang(third)
        // ...but a third submit from that address while both are in flight is refused at once.
        const again = await w.post(
          { json: true, headers: { 'x-forwarded-for': '102.89.4.17' } },
          second,
        )
        expect(again.status).toBe(429)
        expect(again.headers.get('retry-after')).toBe('60')
        // Another address, another link: goes straight through.
        const other = await w.post(
          { json: true, headers: { 'x-forwarded-for': '197.210.8.9' } },
          second,
        )
        expect(other.status).toBe(200)
        for (const h of [first, twin]) {
          const res = await h.res
          h.slow.end()
          expect(res.status).toBe(408)
          expect(await res.json()).toMatchObject({ status: 'error' })
        }
        expect(await w.stored()).toMatchObject({
          details: 0,
          link: { status: 'sent', refusedSubmits: 0 },
        })
      } finally {
        env.TRUSTED_IP_HEADER = header
      }
    }))

  it('stops a chunked body (no Content-Length) past 21 MB with 413', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chunk = new Uint8Array(1024 * 1024)
      let sent = 0
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent >= 23) return controller.close()
          sent += 1
          controller.enqueue(chunk)
        },
      })
      const res = await w.app.request(`/apply/${w.token}`, {
        method: 'POST',
        body,
        duplex: 'half',
        headers: { 'content-type': 'multipart/form-data; boundary=x', accept: 'application/json' },
      } as RequestInit)
      expect(res.headers.get('content-length')).toBeNull()
      expect(res.status).toBe(413)
      expect(await res.json()).toMatchObject({ status: 'too_big' })
    }))
})

describe('what a refused no-JS submit keeps and counts', () => {
  it('cuts each kept value to its field’s longest, and never keeps the ID number', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const huge = 'A'.repeat(50_000)
      const res = await w.post({ fields: { ...ADAEZE, pep: '', name: huge, address: huge } })
      expect(res.status).toBe(422)
      const html = await res.text()
      expect(html).not.toContain('A'.repeat(301))
      expect(html).not.toContain(ADAEZE.idNumber)
    }))

  it('a repeated field is a form-level problem, not an ID-photo error, and counts', () =>
    withRollback(async (tx) => {
      const other = await publicWorld(tx)
      const form = new FormData()
      for (const [k, v] of Object.entries(ADAEZE)) form.append(k, v)
      form.append('name', 'Someone Else')
      const twice = await other.app.request(`/apply/${other.token}`, {
        method: 'POST',
        body: form,
        headers: { accept: 'application/json' },
      })
      expect(twice.status).toBe(422)
      const body = (await twice.json()) as { status: string; message?: string; errors?: unknown }
      expect(body.status).toBe('error')
      expect(body.message).toContain("didn't come through")
      expect(body.errors).toBeUndefined()
      expect((await other.stored()).link?.refusedSubmits).toBe(1)
    }))

  it('doesn’t count a refusal that only asks for source of funds', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const res = await w.post({ fields: { ...ADAEZE, sourceOfFunds: '' }, json: true })
      expect(res.status).toBe(422)
      expect(await res.json()).toMatchObject({ errors: { sourceOfFunds: expect.any(String) } })
      expect((await w.stored()).link?.refusedSubmits).toBe(0)
    }))
})

describe('the no-JS thank-you after its 303', () => {
  it('reads again on refresh without posting, for this link only, and nobody else’s', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const before = await w.app.request(`/apply/${w.token}/thanks`)
      expect(before.status).toBe(404)
      const posted = await w.post()
      expect(posted.status).toBe(303)
      for (let i = 0; i < 2; i++) {
        const res = await w.app.request(`/apply/${w.token}/thanks`)
        expect(res.status).toBe(200)
        expectGuardHeaders(res)
        const html = await res.text()
        expect(html).toContain('Thank you, Adaeze.')
        expect(html).not.toContain(ADAEZE.email)
      }
      expect((await w.stored()).details).toBe(1)
      const unknown = await w.app.request('/apply/AAAAAAAAAAAAAAAAAAAAAA/thanks')
      expect(unknown.status).toBe(404)
    }))
})
