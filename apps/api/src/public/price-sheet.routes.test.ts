import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import type { DbOrTx } from '@/db/client'
import {
  brandings,
  organizationOverrides,
  priceSheetLinks,
  projectParcels,
  projects,
  units,
} from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { logger } from '@/lib/logger'
import { createRateLimiter, type RateLimiter } from '@/lib/rate-limit'
import { createSemaphore, type Semaphore } from '@/lib/semaphore'
import { NEVER_PUBLIC, priceSheetWorld, VENTO_MARK } from '@/modules/sales/price-sheet.test-world'
import { createLink, turnOffLink } from '@/modules/sales/price-sheet-links'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { createReadyFile, forceUnitStatus, setOverride } from '@/test/factories'
import { throwingDb } from '@/test/throwing-db'
import { loggedPath } from './price-sheet.routes'

// The public price sheet over HTTP (decision 0044, plan §11 "Links"): the page and its PDF for a
// live link; one identical neutral 404 for every dead cause; limits before any read; the headers
// on every answer; no cookie; the token never in a log line.

const storage = createMemoryStorage()

function appOn(db: DbOrTx, options: { limiter?: RateLimiter; slots?: Semaphore } = {}) {
  return createApp({
    db: db as Parameters<typeof createApp>[0]['db'],
    auth: {} as Auth,
    mailer: createMemoryTransport(),
    storage,
    rateLimiter: options.limiter ?? createRateLimiter(true),
    pdfSlots: options.slots,
  })
}

async function shared(tx: DbOrTx) {
  const w = await priceSheetWorld(tx)
  const { link } = await createLink(await w.ctxOf(w.grace.user), w.vg.id)
  const token = link.url?.split('/p/')[1] ?? ''
  return { w, token, app: appOn(tx) }
}

function expectGuardHeaders(res: Response) {
  expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(res.headers.get('referrer-policy')).toBe('no-referrer')
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  expect(res.headers.get('content-security-policy')).toMatch(
    /^default-src 'none'; img-src 'self'; style-src 'nonce-[A-Za-z0-9+/=]+'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'$/,
  )
  expect(res.headers.get('set-cookie')).toBeNull()
}

/** The page with this request's nonce and the token taken out, so two answers compare. */
const neutralBody = async (res: Response, token = '') =>
  (await res.text()).replace(/nonce="[^"]*"/g, 'nonce=""').replaceAll(token || '\u0000', '<t>')

afterEach(() => {
  vi.restoreAllMocks()
})

describe('GET /p/:token', () => {
  it('draws the sheet: 200, the headers, the developer name, no unit numbers, no Vento mark', () =>
    withRollback(async (tx) => {
      const { w, token, app } = await shared(tx)
      const res = await app.request(`/p/${token}`)
      expect(res.status).toBe(200)
      expectGuardHeaders(res)
      const html = await neutralBody(res, token)
      expect(html).toContain(`<title>Victoria Gardens Phase 2 · ${w.org.name}</title>`)
      expect(html).toContain('₦85,000,000')
      expect(html).toContain('href="/p/<t>/pdf"')
      expect(html).not.toContain('<script')
      const text = html.replace(/\d{1,2}:\d{2}/g, '<hh:mm>')
      for (const word of [...NEVER_PUBLIC, ...VENTO_MARK]) expect(text).not.toContain(word)
    }))

  it('serves the logo through the link, and only while it lives', () =>
    withRollback(async (tx) => {
      const { w, token, app } = await shared(tx)
      expect((await app.request(`/p/${token}/logo`)).status).toBe(404)
      const logo = await createReadyFile(tx, w.org, {
        uploadedBy: w.org.owner,
        purpose: 'brand_logo',
        attached: true,
        storage,
      })
      await tx.insert(brandings).values({
        organizationId: w.org.id,
        logoFileId: logo.id,
        primaryColour: '#14532D',
        updatedByUserId: w.org.owner.id,
      })
      expect(await (await app.request(`/p/${token}`)).text()).toContain(`src="/p/${token}/logo"`)
      const res = await app.request(`/p/${token}/logo`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/png')
      expectGuardHeaders(res)
    }))

  it('every dead cause is the same 404: unknown, bad shape, turned off, archived, Sales off', () =>
    withRollback(async (tx) => {
      const { w, token, app } = await shared(tx)
      const unknown = await app.request('/p/AAAAAAAAAAAAAAAAAAAAAA')
      expect(unknown.status).toBe(404)
      expectGuardHeaders(unknown)
      const reference = await neutralBody(unknown)
      expect(reference).not.toContain(w.org.name)
      const answers = [await app.request('/p/short'), await app.request(`/p/${token}/other`)]
      await setOverride(tx, w.org, { kind: 'release', key: 'sales', enabled: false })
      answers.push(await app.request(`/p/${token}`))
      await tx
        .delete(organizationOverrides)
        .where(eq(organizationOverrides.organizationId, w.org.id))
      // The Sales-off visit turned the link off for good: Sales coming back doesn't revive it.
      answers.push(await app.request(`/p/${token}`))
      const [gone] = await tx
        .select({ reason: priceSheetLinks.turnedOffReason })
        .from(priceSheetLinks)
        .where(eq(priceSheetLinks.organizationId, w.org.id))
      expect(gone?.reason).toBe('feature_off')
      const { link } = await createLink(await w.ctxOf(w.grace.user), w.vg.id)
      const fresh = link.url?.split('/p/')[1] ?? ''
      await turnOffLink(await w.ctxOf(w.grace.user), w.vg.id)
      answers.push(await app.request(`/p/${fresh}`), await app.request(`/p/${fresh}/pdf`))
      for (const res of answers) {
        expect(res.status).toBe(404)
        expectGuardHeaders(res)
        expect(await neutralBody(res, token)).toBe(reference)
      }
    }))

  it('no prices to show is a 200 with the message, and the PDF goes back to the page', () =>
    withRollback(async (tx) => {
      const { w, token, app } = await shared(tx)
      await forceUnitStatus(tx, eq(units.projectId, w.vg.id), 'subscribed')
      const res = await app.request(`/p/${token}`)
      expect(res.status).toBe(200)
      expect(await res.text()).not.toContain('Download PDF')
      const pdf = await app.request(`/p/${token}/pdf`)
      expect(pdf.status).toBe(303)
      expect(pdf.headers.get('location')).toBe(`/p/${token}`)
    }))

  it('with Land on and no linked parcel, nothing is for sale on the page or in its PDF', () =>
    withRollback(async (tx) => {
      const { w, token, app } = await shared(tx)
      await tx.delete(projectParcels).where(eq(projectParcels.projectId, w.vg.id))
      const res = await app.request(`/p/${token}`)
      expect(res.status).toBe(200)
      const html = await res.text()
      expect(html).not.toContain('Download PDF')
      expect(html).not.toContain('₦85,000,000')
      expect((await app.request(`/p/${token}/pdf`)).status).toBe(303)
    }))
})

describe('GET /p/:token/pdf', () => {
  it('is the PDF, as an attachment, with the headers', () =>
    withRollback(async (tx) => {
      const { token, app } = await shared(tx)
      const res = await app.request(`/p/${token}/pdf`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/pdf')
      expect(res.headers.get('content-disposition')).toMatch(
        /^attachment; filename="Victoria Gardens Phase 2 price sheet \d{4}-\d{2}-\d{2}\.pdf"; filename\*=UTF-8''Victoria%20Gardens/,
      )
      expectGuardHeaders(res)
      expect(new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
    }))

  it('names a download in any script: an ASCII fallback beside the UTF-8 name', () =>
    withRollback(async (tx) => {
      const { w, token, app } = await shared(tx)
      await tx.update(projects).set({ name: 'Ọmọ Gardens' }).where(eq(projects.id, w.vg.id))
      const header = (await app.request(`/p/${token}/pdf`)).headers.get('content-disposition') ?? ''
      expect(header).toMatch(
        /^attachment; filename="_m_ Gardens price sheet \d{4}-\d{2}-\d{2}\.pdf"; /,
      )
      expect(header).toContain("filename*=UTF-8''%E1%BB%8Cm%E1%BB%8D%20Gardens%20price%20sheet%20")
      expect(/^[\x20-\x7e]*$/.test(header)).toBe(true)
    }))

  it('answers 429 when both render slots are busy', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const { link } = await createLink(await w.ctxOf(w.grace.user), w.vg.id)
      const slots = createSemaphore(2)
      slots.tryAcquire()
      slots.tryAcquire()
      const res = await appOn(tx, { slots }).request(`/p/${link.url?.split('/p/')[1]}/pdf`)
      expect(res.status).toBe(429)
      expect(res.headers.get('retry-after')).toBe('60')
      expectGuardHeaders(res)
    }))
})

describe('limits', () => {
  it('the 31st request in a minute from one address is 429 before any read', async () => {
    const limiter = createRateLimiter(true)
    const token = 'AAAAAAAAAAAAAAAAAAAAAB'
    // 30 reads went ahead (they would each have read the database once).
    for (let i = 0; i < 30; i += 1) limiter.hit('p:ip:unknown', 30)
    const res = await appOn(throwingDb(), { limiter }).request(`/p/${token}`)
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('60')
    expectGuardHeaders(res)
  })

  it('a PDF counts double', async () => {
    const limiter = createRateLimiter(true)
    for (let i = 0; i < 29; i += 1) limiter.hit('p:ip:unknown', 30)
    // One count left: a page would go ahead, a PDF can't.
    const res = await appOn(throwingDb(), { limiter }).request('/p/AAAAAAAAAAAAAAAAAAAAAB/pdf')
    expect(res.status).toBe(429)
  })

  it('50,000 random tokens from one address leave the map bounded and sign-in limits working', async () => {
    const limiter = createRateLimiter(true)
    const app = appOn(throwingDb(), { limiter })
    const started = performance.now()
    for (let i = 0; i < 50_000; i += 1) {
      const token = i.toString(36).padStart(22, 'A')
      const res = await app.request(`/p/${token}`)
      if (i >= 30) expect(res.status).toBe(429)
    }
    // One address key and the 30 tokens it was allowed before its limit.
    expect(limiter.size).toBeLessThanOrEqual(31)
    expect(performance.now() - started).toBeLessThan(30_000)
    for (let i = 0; i < 5; i += 1) expect(limiter.hit('sign-in:ip:102.89.34.17', 5)).toBe(0)
    expect(limiter.hit('sign-in:ip:102.89.34.17', 5)).toBeGreaterThan(0)
  }, 60_000)

  it('a bad shape is 404 without a read or a counter', async () => {
    const limiter = createRateLimiter(true)
    expect((await appOn(throwingDb(), { limiter }).request('/p/not-a-token')).status).toBe(404)
    expect(
      (await appOn(throwingDb(), { limiter }).request(`/p/${'A'.repeat(22)}/pdf/x`)).status,
    ).toBe(404)
    expect(limiter.size).toBe(0)
  })

  it('a bad shape is 404 without a read', async () => {
    const res = await appOn(throwingDb()).request('/p/not-a-token')
    expect(res.status).toBe(404)
  })
})

describe('the request log', () => {
  it('never carries the token', () =>
    withRollback(async (tx) => {
      const { token, app } = await shared(tx)
      const info = vi.spyOn(logger, 'info')
      await app.request(`/p/${token}`)
      await app.request(`/p/${token}/pdf`)
      const lines = JSON.stringify(info.mock.calls)
      expect(lines).toContain('/p/<redacted>')
      expect(lines).not.toContain(token)
    }))

  it('redacts application form tokens too, keeping what follows (Sales slice 4)', () => {
    expect(loggedPath('/apply/abcDEF0123456789abcdef')).toBe('/apply/<redacted>')
    expect(loggedPath('/apply/abcDEF0123456789abcdef/prefill')).toBe('/apply/<redacted>/prefill')
    expect(loggedPath('/p/abcDEF0123456789abcdef/pdf')).toBe('/p/<redacted>/pdf')
    expect(loggedPath('/rpc/sales/applications/list')).toBe('/rpc/sales/applications/list')
    expect(loggedPath('/applications')).toBe('/applications')
  })
})
