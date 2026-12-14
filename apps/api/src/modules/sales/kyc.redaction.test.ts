import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '@/app'
import type { DbOrTx } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import { env } from '@/env'
import { logger } from '@/lib/logger'
import { exportAudit } from '@/modules/audit/audit-read.service'
import { ADAEZE, publicWorld } from '@/public/application.test-world'
import type { MemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { contextFor, createBuyer, createKycFile, type TestUser } from '@/test/factories'
import { testContext } from '@/test/router-client'
import { buyersWorld } from './buyers.test-world'

// Decision 0041's promise, tested end to end (plan §11 *Redaction*): plant a NIN and a passport
// number, run every KYC write and read over HTTP as the owner, Grace (sales) and a viewer, then
// search every audit row, the audit CSV, every log line, every response and every error body
// (validation, conflict and a forced 500) for either number or any 6-character run of one.

const NIN = '00012345678'
const PASSPORT = 'B04774921'

const runs = (s: string) => Array.from({ length: s.length - 5 }, (_, i) => s.slice(i, i + 6))
const NEEDLES = [...runs(NIN), ...runs(PASSPORT)]

/**
 * Ids, timestamps and signed links are random digits and hex: taken out before searching, so a
 * chance "123456" inside one can't fail the test. Nothing personal is ever inside them.
 */
function scrub(text: string): string {
  return text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/\d{4}-\d{2}-\d{2}[T ][0-9:.]+(Z|[+-]\d{2}(:?\d{2})?)?/g, '<time>')
    .replace(/"url":"[^"]*"/g, '"url":"<link>"')
    .replace(/VE-[A-Z0-9-]+/g, '<reference>')
}

function leaks(texts: readonly string[], needles: readonly string[] = NEEDLES): string[] {
  return texts.flatMap((t, i) =>
    needles.filter((n) => scrub(t).toUpperCase().includes(n)).map((n) => `#${i}: ${n}`),
  )
}

/** The app over HTTP as `user`, on the test's transaction (or a database that fails). */
function http(db: DbOrTx, user: TestUser, storage: MemoryStorage) {
  const app = createApp({
    db: db as Parameters<typeof createApp>[0]['db'],
    auth: testContext(db, user).auth,
    mailer: createMemoryTransport(),
    storage,
  })
  return async (path: string, input: unknown) => {
    const res = await app.request(`/rpc/${path.replaceAll('.', '/')}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: env.WEB_ORIGIN },
      body: JSON.stringify({ json: input }),
    })
    const text = await res.text()
    const body = JSON.parse(text) as { json: Record<string, unknown> }
    return { status: res.status, text, json: body.json }
  }
}

/** A database whose transactions fail as Drizzle's do: the query's parameters in the message. */
function failingTransactions(tx: DbOrTx): DbOrTx {
  const failure = new Error(
    `Failed query: update "buyer_kyc" set "id_number_last4" = $1\nparams: ${NIN},${PASSPORT}`,
    { cause: Object.assign(new Error(`value ${NIN} violates`), { code: '23514' }) },
  )
  return new Proxy(tx, {
    get(target, property, receiver) {
      if (property === 'transaction') return () => Promise.reject(failure)
      return Reflect.get(target, property, receiver)
    },
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('planted ID numbers never leave the encrypted columns', () => {
  it('stay out of audit, the CSV, logs, responses and error bodies', { timeout: 30_000 }, () =>
    withRollback(async (tx) => {
      const logs: string[] = []
      for (const level of ['debug', 'info', 'warn', 'error'] as const) {
        vi.spyOn(logger, level).mockImplementation((message, fields) => {
          logs.push(JSON.stringify({ message, fields }))
        })
      }
      const w = await buyersWorld(tx)
      const texts: string[] = []
      const grace = http(tx, w.grace.user, w.storage)
      const ngozi = http(tx, w.ngozi.user, w.storage)
      const call = async (as: typeof grace, path: string, input: unknown, status = 200) => {
        const r = await as(path, input)
        texts.push(r.text)
        expect({ path, status: r.status }).toEqual({ path, status })
        return r.json
      }
      const added = await call(grace, 'sales.buyers.create', {
        kind: 'individual',
        name: 'Ifeoma Nnaji',
        phone: '+447700900987',
        country: 'GB',
      })
      const id = String(added.id)
      // Validation: a 9-digit NIN, described and never echoed.
      await call(
        grace,
        'sales.kyc.save',
        { contactId: id, expectedVersion: 1, idType: 'nin', idNumber: NIN.slice(0, 9) },
        400,
      )
      const scan = await createKycFile(tx, w.org, { uploadedBy: w.grace.user, storage: w.storage })
      let kyc = await call(grace, 'sales.kyc.save', {
        contactId: id,
        expectedVersion: 1,
        idType: 'nin',
        idNumber: NIN,
        idScanFileId: scan.id,
        address: '3 Ozumba Mbadiwe, Victoria Island',
        occupation: 'Architect',
        sourceOfFunds: 'employment',
        pep: false,
      })
      // Replace with a passport, and a fresh scan.
      const scan2 = await createKycFile(tx, w.org, { uploadedBy: w.grace.user, storage: w.storage })
      kyc = await call(grace, 'sales.kyc.save', {
        contactId: id,
        expectedVersion: kyc.version,
        idType: 'passport',
        idIssuingCountry: 'NG',
        idNumber: PASSPORT,
        idExpiresOn: '2031-01-31',
        idScanFileId: scan2.id,
      })
      // Conflict: the same passport on another person.
      const twin = await createBuyer(tx, w.org, { name: 'Ifeoma N.', phone: '+447700900555' })
      await call(
        grace,
        'sales.kyc.save',
        {
          contactId: twin.id,
          expectedVersion: 1,
          idType: 'passport',
          idIssuingCountry: 'NG',
          idNumber: PASSPORT,
        },
        409,
      )
      kyc = await call(ngozi, 'sales.kyc.verify', { contactId: id, expectedVersion: kyc.version })
      kyc = await call(ngozi, 'sales.kyc.flag', {
        contactId: id,
        expectedVersion: kyc.version,
        note: 'Photo page is cropped',
      })
      await call(ngozi, 'sales.kyc.fileLink', { contactId: id, fileId: scan.id })
      // Every read, as three roles.
      const from = lagosTodayIso()
      for (const user of [w.org.owner, w.grace.user, w.viewer.user]) {
        const as = http(tx, user, w.storage)
        await call(as, 'sales.kyc.get', { contactId: id })
        await call(as, 'sales.contacts.get', { id })
        await call(as, 'sales.contacts.activity', { id })
        await call(as, 'sales.contacts.list', { q: 'Ifeoma' })
        await call(as, 'sales.buyers.list', {})
      }
      await call(http(tx, w.org.owner, w.storage), 'audit.list', { from, to: from })
      // A forced 500 with both numbers in the database error.
      const broken = http(failingTransactions(tx), w.grace.user, w.storage)
      const failed = await broken('sales.kyc.save', {
        contactId: id,
        expectedVersion: kyc.version,
        idType: 'nin',
        idNumber: NIN,
      })
      texts.push(failed.text)
      expect(failed.status).toBe(500)
      const csv = await exportAudit(await w.ctx(w.org.owner), { from, to: from })
      const rows = await tx.execute<{ row: string }>(
        sql`select row_to_json(a)::text as row from audit_events a where organization_id = ${w.org.id}`,
      )
      expect(rows.rows.length).toBeGreaterThan(5)
      expect({
        audit: leaks(rows.rows.map((r) => r.row)),
        csv: leaks([await csv.text()]),
        logs: leaks(logs),
        responses: leaks(texts),
      }).toEqual({ audit: [], csv: [], logs: [], responses: [] })
      // The answers did carry the mask, so the search would have seen a leak.
      expect(texts.some((t) => t.includes('•••••4921'))).toBe(true)
      expect(logs.some((l) => l.includes('Unhandled procedure error'))).toBe(true)
    }),
  )
})

/** Digits that share no 6-character run with the world's phones (+44 7911 123456, +234 803 1234567). */
const APP_NIN = '58209317460'
const APP_NEEDLES = runs(APP_NIN)

describe('a planted ID number on an application (decision 0047)', () => {
  it('stays sealed through submit, review, Accept and the buyer page', { timeout: 30_000 }, () =>
    withRollback(async (tx) => {
      const logs: string[] = []
      for (const level of ['debug', 'info', 'warn', 'error'] as const) {
        vi.spyOn(logger, level).mockImplementation((message, fields) => {
          logs.push(JSON.stringify({ message, fields }))
        })
      }
      const w = await publicWorld(tx)
      const texts: string[] = []
      const fields = { ...ADAEZE, idNumber: APP_NIN }
      // Refused (a 9-digit NIN) without and with the script, then the real submit and thank-you.
      for (const json of [false, true]) {
        const refused = await w.post({ fields: { ...fields, idNumber: APP_NIN.slice(0, 9) }, json })
        texts.push(await refused.text())
      }
      const posted = await w.post({ fields })
      expect(posted.status).toBe(303)
      texts.push(await (await w.follow(posted)).text())
      const grace = http(tx, w.grace.user, w.storage)
      const call = async (path: string, input: unknown, as = grace) => {
        const r = await as(path, input)
        texts.push(r.text)
        expect({ path, status: r.status }).toEqual({ path, status: 200 })
        return r.json
      }
      const id = w.sent.application.id
      await call('sales.applications.list', {})
      const review = await call('sales.applications.get', { id })
      const done = await call('sales.applications.accept', {
        id,
        expectedVersion: review.version,
        as: { mode: 'new' },
      })
      await call('sales.applications.get', { id })
      await call('sales.applications.forBuyer', { contactId: done.contactId })
      await call('sales.kyc.get', { contactId: done.contactId })
      const from = lagosTodayIso()
      await call('audit.list', { from, to: from }, http(tx, w.org.owner, w.storage))
      const ctx = await contextFor(tx, w.org.owner, w.org, w.storage)
      const csv = await exportAudit(ctx, { from, to: from })
      const rows = await tx.execute<{ row: string }>(
        sql`select row_to_json(a)::text as row from audit_events a where organization_id = ${w.org.id}`,
      )
      expect({
        audit: leaks(
          rows.rows.map((r) => r.row),
          APP_NEEDLES,
        ),
        csv: leaks([await csv.text()], APP_NEEDLES),
        logs: leaks(logs, APP_NEEDLES),
        responses: leaks(texts, APP_NEEDLES),
      }).toEqual({ audit: [], csv: [], logs: [], responses: [] })
      // The review did carry the mask, so the search would have seen a leak.
      expect(texts.some((t) => t.includes('•••••7460'))).toBe(true)
    }),
  )
})
