import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '@/app'
import type { DbOrTx } from '@/db/client'
import { salesApplications } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { env } from '@/env'
import { logger } from '@/lib/logger'
import { exportAudit } from '@/modules/audit/audit-read.service'
import { memoryIo } from '@/platform/cli/io'
import { runCommand } from '@/platform/cli/run'
import { ADAEZE, publicWorld } from '@/public/application.test-world'
import type { MemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createBuyer,
  createKyc,
  createKycFile,
  createSuperAdmin,
  type TestUser,
} from '@/test/factories'
import { testContext } from '@/test/router-client'
import { eraseDueApplications } from './applications/erase'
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

/**
 * Applicants' numbers, sharing no 6-character run with the world's phones (+44 7911 123456,
 * +234 803 1234567, +234 803 000000x) or each other.
 */
const APP_NIN = '58209317460'
const APP_NIN2 = '69382015749'
const APP_NIN3 = '84061937205'
const APP_NEEDLES = [...runs(APP_NIN), ...runs(APP_NIN2), ...runs(APP_NIN3)]

/**
 * A database whose Accept fails after the number was re-sealed for the buyer (the application's
 * update throws, as Drizzle does: the query's parameters, planted numbers among them, in the
 * message). Only the outermost transaction is wrapped; everything else passes through.
 */
function failingAfterReseal(tx: DbOrTx): DbOrTx {
  const failure = new Error(
    `Failed query: update "sales_applications" set "status" = $1\nparams: ${APP_NIN},${APP_NIN2}`,
    { cause: Object.assign(new Error(`value ${APP_NIN} violates`), { code: '23514' }) },
  )
  const failing = (inner: DbOrTx): DbOrTx =>
    new Proxy(inner, {
      get(target, property, receiver) {
        if (property === 'update') {
          return (table: unknown) => {
            if (table === salesApplications) throw failure
            return target.update(table as typeof salesApplications)
          }
        }
        return Reflect.get(target, property, receiver)
      },
    })
  return new Proxy(tx, {
    get(target, property, receiver) {
      if (property === 'transaction') {
        return (run: (inner: DbOrTx) => Promise<unknown>) =>
          target.transaction((inner) => run(failing(inner)))
      }
      return Reflect.get(target, property, receiver)
    },
  })
}

describe('planted ID numbers on applications (decision 0047)', () => {
  it(
    'stay sealed through submit, review, refusals, a failed Accept, Accept, Decline, rotation and erasure',
    { timeout: 60_000 },
    () =>
      withRollback(async (tx) => {
        const logs: string[] = []
        for (const level of ['debug', 'info', 'warn', 'error'] as const) {
          vi.spyOn(logger, level).mockImplementation((message, fields) => {
            logs.push(JSON.stringify({ message, fields }))
          })
        }
        const w = await publicWorld(tx)
        // Chidi already holds the first applicant's NIN; Bola has the second's phone.
        const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze', phone: '+2348030000001' })
        await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, idType: 'nin', number: APP_NIN })
        await createBuyer(tx, w.org, { name: 'Bola Ade', phone: '+447911000222' })
        const texts: string[] = []
        const fields = { ...ADAEZE, idNumber: APP_NIN }
        // Refused (a 9-digit NIN) without and with the script, then the real submit and thank-you.
        for (const json of [false, true]) {
          const refused = await w.post({
            fields: { ...fields, idNumber: APP_NIN.slice(0, 9) },
            json,
          })
          texts.push(await refused.text())
        }
        const posted = await w.post({ fields })
        expect(posted.status).toBe(303)
        texts.push(await (await w.follow(posted)).text())
        // Two more applicants: one whose phone is Bola's, one who asks us to stop.
        const submit = async (name: string, idNumber: string, phone: string) => {
          const sent = await w.send({ name })
          const token = sent.url.split('/apply/')[1] ?? ''
          const res = await w.post(
            { fields: { ...ADAEZE, name, declarationName: name, idNumber, phone } },
            token,
          )
          expect(res.status).toBe(303)
          return sent.application.id
        }
        const second = await submit('Bisi Ade', APP_NIN2, '7911 000222')
        const third = await submit('Kemi Ade', APP_NIN3, '7911 000333')
        const grace = http(tx, w.grace.user, w.storage)
        const owner = http(tx, w.org.owner, w.storage)
        const call = async (path: string, input: unknown, as = grace, status = 200) => {
          const r = await as(path, input)
          texts.push(r.text)
          expect({ path, status: r.status }).toEqual({ path, status })
          return r.json
        }
        const id = w.sent.application.id
        await call('sales.applications.list', {})
        const review = await call('sales.applications.get', { id })
        expect(JSON.stringify(review.matches)).toContain('"id"')
        await call('sales.applications.scanLink', { id, kind: 'id_scan' })
        const v = (r: Record<string, unknown>) => r.version as number
        // Refusals: the number is Chidi's; Bisi's phone is Bola's.
        await call(
          'sales.applications.accept',
          { id, expectedVersion: v(review), as: { mode: 'new' } },
          grace,
          409,
        )
        const review2 = await call('sales.applications.get', { id: second })
        await call(
          'sales.applications.accept',
          { id: second, expectedVersion: v(review2), as: { mode: 'new' } },
          grace,
          409,
        )
        // A forced 500 after the re-seal, then the Accept that stands (Use Chidi Eze).
        const failing = http(failingAfterReseal(tx), w.grace.user, w.storage)
        const asChidi = { mode: 'existing', contactId: chidi.id }
        await call(
          'sales.applications.accept',
          { id, expectedVersion: v(review), as: asChidi },
          failing,
          500,
        )
        const done = await call('sales.applications.accept', {
          id,
          expectedVersion: v(review),
          as: asChidi,
        })
        await call('sales.applications.get', { id })
        await call('sales.applications.forBuyer', { contactId: done.contactId })
        await call('sales.kyc.get', { contactId: done.contactId })
        // Decline Bisi (her number held until erased) and erase Kemi at once.
        await call('sales.applications.decline', {
          id: second,
          expectedVersion: v(review2),
          reason: 'not_a_fit',
          note: null,
        })
        const review3 = await call('sales.applications.get', { id: third })
        await call('sales.applications.decline', {
          id: third,
          expectedVersion: v(review3),
          reason: 'asked_to_stop',
          note: null,
        })
        // Key rotation over the CLI, with Bisi's number still held, then her erasure.
        const admin = await createSuperAdmin(tx)
        const io = memoryIo([])
        const code = await runCommand(
          'pii',
          [
            'rotate-data-key',
            '--organization',
            w.org.id,
            '--yes',
            '--by',
            admin.email,
            '--reason',
            'Drill',
          ],
          {
            db: tx,
            io,
            operator: 'devops@api-1',
            mailer: createMemoryTransport(),
            now: () => new Date(),
          },
        )
        expect(code).toBe(0)
        expect(io.output.at(-1)).toMatch(
          /re-encrypted: 1 on KYC, 1 on applications, 0 vendor tax IDs\. Integration secrets re-encrypted: 0\. Payment links re-sealed: 0\.$/,
        )
        texts.push(...io.output)
        expect(
          await eraseDueApplications(tx, new Date(Date.now() + 91 * 86_400_000)),
        ).toBeGreaterThan(0)
        const from = lagosTodayIso()
        await call('audit.list', { from, to: from }, owner)
        const ctx = await contextFor(tx, w.org.owner, w.org, w.storage)
        const csv = await exportAudit(ctx, { from, to: from })
        const table = async (name: string) =>
          (
            await tx.execute<{ row: string }>(
              sql`select row_to_json(t)::text as row from ${sql.identifier(name)} t where organization_id = ${w.org.id}`,
            )
          ).rows.map((r) => r.row)
        const platform = await tx.execute<{ row: string }>(
          sql`select row_to_json(p)::text as row from platform_audit_events p where organization_id = ${w.org.id}`,
        )
        expect({
          audit: leaks(await table('audit_events'), APP_NEEDLES),
          platform: leaks(
            platform.rows.map((r) => r.row),
            APP_NEEDLES,
          ),
          files: leaks(await table('files'), APP_NEEDLES),
          documents: leaks(await table('buyer_kyc_documents'), APP_NEEDLES),
          contacts: leaks(await table('contacts'), APP_NEEDLES),
          details: leaks(await table('sales_application_details'), APP_NEEDLES),
          csv: leaks([await csv.text()], APP_NEEDLES),
          logs: leaks(logs, APP_NEEDLES),
          responses: leaks(texts, APP_NEEDLES),
        }).toEqual({
          audit: [],
          platform: [],
          files: [],
          documents: [],
          contacts: [],
          details: [],
          csv: [],
          logs: [],
          responses: [],
        })
        // The searches could have found one: the review carried the mask, the 500 its message.
        expect(texts.some((t) => t.includes('•••••7460'))).toBe(true)
        expect(texts.some((t) => t.includes('"code":"INTERNAL_SERVER_ERROR"'))).toBe(true)
      }),
  )
})
