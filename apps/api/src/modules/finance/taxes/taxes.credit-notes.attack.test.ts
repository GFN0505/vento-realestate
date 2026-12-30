import { sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { DbOrTx } from '@/db/client'
import type { Mailer } from '@/email/mailer'
import { createMemoryTransport } from '@/email/transports/memory'
import { memoryIo } from '@/platform/cli/io'
import { runCommand } from '@/platform/cli/run'
import { withRollback } from '@/test/db'
import {
  createMember,
  createSuperAdmin,
  createUser,
  setOverride,
  startBooks,
} from '@/test/factories'
import { pdfBytesText } from '@/test/pdf-bytes'
import { clientAs } from '@/test/router-client'
import { sentAndApproved } from '../bills/bills.approve.test-world'
import { payAs, payInput } from '../bills/bills.pay.test-world'
import { drainOrganization, drainsSettled, emailCreditNotes } from './credit-note-send'
import {
  ADE_TAX_ID,
  accountBill,
  nrsKey,
  ogunKey,
  remitAs,
  remitIn,
  type TaxesWorld,
  taxesWorld,
} from './taxes.test-world'

// Attacks on WHT credit note delivery (Finance slice 10 PR 2).

const T = { timeout: 120_000 }
const BUA = 'accounts@bua.attack.example'
const ROOF = 'finance@roof.attack.example'
const ADE = 'ade.attack@example.com'

async function setEmail(tx: DbOrTx, w: TaxesWorld, id: string, email: string | null) {
  await tx.execute(sql`update contacts set email = ${email}
    where organization_id = ${w.org.id} and id = ${id}`)
}

async function rows(tx: DbOrTx, orgId: string) {
  const r = await tx.execute<{
    id: string
    number: number
    status: string
    attempts: number
    due_in: number | null
    pdf: string | null
    snapshot: {
      totalWht: string
      totalBase: string
      payment: { settled: string }
      lines: { base: string; amount: string }[]
    }
  }>(sql`
    select id, number, email_status::text as status, email_attempts as attempts,
      round(extract(epoch from email_next_at - now()) / 60)::int as due_in, pdf_file_id as pdf,
      snapshot
    from wht_credit_notes where organization_id = ${orgId} order by entity_id, number`)
  return r.rows
}

const makeDue = (tx: DbOrTx, orgId: string) =>
  tx.execute(sql`update wht_credit_notes set email_next_at = now() - interval '1 second'
    where organization_id = ${orgId} and email_next_at is not null`)

async function emailedAudits(tx: DbOrTx, orgId: string) {
  const r = await tx.execute<{ n: number }>(sql`select count(*)::int as n from audit_events
    where organization_id = ${orgId} and action = 'finance.wht_credit_note.emailed'`)
  return r.rows[0]?.n
}

/** BUA ₦392,000.00 and Lagos Roofing ₦500,000.00 to the NRS: WHT-CN-0001 and 0002. */
async function remitted(tx: DbOrTx) {
  const w = await taxesWorld(tx)
  const out = await remitAs(tx, w, remitIn(w))
  return { w, remittanceId: out.remittanceId }
}

async function cron(
  tx: DbOrTx,
  w: TaxesWorld,
  mailer: Mailer,
  args: string[] = [],
  scheduled = true,
) {
  const io = memoryIo([])
  const code = await runCommand('finance', ['credit-notes-send', ...args], {
    db: tx,
    io,
    operator: 'cron@api-1',
    mailer,
    storage: w.storage,
    now: () => new Date(),
    scheduled,
  })
  return { code, out: [...io.output, ...io.errors].join('\n') }
}

describe('many notes to one vendor', () => {
  it('12 notes go as two emails of 10 and 2, in number order, each sent once', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      for (let i = 0; i < 11; i++) {
        const billId = await accountBill(tx, w, {
          number: `LRC-M-${i}`,
          total: '100000.00',
          vendorId: w.roofing.id,
        })
        await payAs(tx, w, await payInput(w, billId, '100000.00'))
      }
      const out = await remitAs(
        tx,
        w,
        remitIn(w, { expectedAmount: '914000.00', expectedCount: 13 }),
      )
      await setEmail(tx, w, w.roofing.id, ROOF)
      const { client, mailer } = clientAs(tx, w.tunde.user, { storage: w.storage })
      const queued = await client.finance.taxes.emailCreditNotes({
        remittanceId: out.remittanceId,
      })
      expect(queued).toMatchObject({ queued: 12, noEmail: 1 })
      await drainsSettled()
      const sent = mailer.to(ROOF)
      expect(sent.map((m) => m.attachments?.length)).toEqual([10, 2])
      const names = sent.flatMap((m) => m.attachments?.map((a) => a.name) ?? [])
      expect(names).toEqual(
        Array.from({ length: 12 }, (_, i) => `WHT-CN-${String(i + 2).padStart(4, '0')}.pdf`),
      )
      expect(await emailedAudits(tx, w.org.id)).toBe(12)
      expect(sent[1]?.text).toContain('2 payments')
    }),
  )
})

describe('vendors with no email address', () => {
  it('are counted as vendors, however many notes each has', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      for (let i = 0; i < 3; i++) {
        const billId = await accountBill(tx, w, {
          number: `LRC-N-${i}`,
          total: '100000.00',
          vendorId: w.roofing.id,
        })
        await payAs(tx, w, await payInput(w, billId, '100000.00'))
      }
      const out = await remitAs(
        tx,
        w,
        remitIn(w, { expectedAmount: '898000.00', expectedCount: 5 }),
      )
      const { client } = clientAs(tx, w.tunde.user, { storage: w.storage })
      const sent = await client.finance.taxes.emailCreditNotes({ remittanceId: out.remittanceId })
      expect(sent).toMatchObject({ queued: 0, noEmail: 5 })
      expect(sent.notice).toBe('2 vendors have no email address')
      const month = await client.finance.taxes.month({ entityId: w.victoria.id, month: '2026-12' })
      const nrs = month.companies[0]?.periods.find((p) => p.key.authority === 'nrs')
      expect(nrs?.remittances[0]?.creditNotes).toMatchObject({ noEmail: 5, noEmailVendors: 2 })
    }),
  )
})

describe('a vendor who gets an email address later', () => {
  it('stays no_email through the cron, and is sent once someone emails again', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      const mailer = createMemoryTransport()
      const first = await emailCreditNotes(await w.ctx(), { remittanceId })
      expect(first).toMatchObject({ queued: 0, noEmail: 2 })
      await setEmail(tx, w, w.bua.id, BUA)
      await cron(tx, w, mailer)
      expect(mailer.messages).toEqual([])
      expect((await rows(tx, w.org.id)).map((r) => r.status)).toEqual(['no_email', 'no_email'])
      const again = await emailCreditNotes(await w.ctx(), { remittanceId })
      expect(again).toMatchObject({ queued: 1, noEmail: 1 })
      await cron(tx, w, mailer)
      expect(mailer.to(BUA)).toHaveLength(1)
    }),
  )

  it('an address of only spaces is no address', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      await setEmail(tx, w, w.bua.id, '   ')
      const out = await emailCreditNotes(await w.ctx(), { remittanceId })
      expect(out).toMatchObject({ queued: 0, noEmail: 2 })
    }),
  )

  it('an address removed after queuing is marked no_email, not sent', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      await setEmail(tx, w, w.bua.id, BUA)
      await emailCreditNotes(await w.ctx(), { remittanceId })
      await setEmail(tx, w, w.bua.id, null)
      const mailer = createMemoryTransport()
      const t = await drainOrganization({ db: tx, storage: w.storage, mailer }, w.org.id)
      expect(t).toMatchObject({ sent: 0, noEmail: 1 })
      expect(mailer.messages).toEqual([])
    }),
  )
})

describe('a send the mailer does not make', () => {
  const kinds = [
    ['skipped by the staging allow-list', { status: 'skipped' }],
    ['inactive', { status: 'failed', kind: 'inactive' }],
  ] as const

  it.each(kinds)('%s is never marked sent, and stops after five tries', T, (_, result) =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      await setEmail(tx, w, w.bua.id, BUA)
      await emailCreditNotes(await w.ctx(), { remittanceId })
      let tries = 0
      const mailer: Mailer = {
        send: async () => {
          tries++
          return result
        },
        sendBatch: async (ms) => ms.map(() => result),
      }
      const deps = { db: tx, storage: w.storage, mailer }
      for (let i = 0; i < 8; i++) {
        await drainOrganization(deps, w.org.id)
        await makeDue(tx, w.org.id)
      }
      expect(tries).toBe(5)
      expect((await rows(tx, w.org.id))[0]).toMatchObject({ status: 'failed', attempts: 5 })
      expect(await emailedAudits(tx, w.org.id)).toBe(0)
    }),
  )

  it('a retry is not sent before its backoff has passed', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      await setEmail(tx, w, w.bua.id, BUA)
      await emailCreditNotes(await w.ctx(), { remittanceId })
      const mailer = createMemoryTransport()
      const deps = { db: tx, storage: w.storage, mailer }
      mailer.failNext('transient')
      await drainOrganization(deps, w.org.id)
      expect(await drainOrganization(deps, w.org.id)).toMatchObject({ sent: 0, failed: 0 })
      expect(mailer.messages).toEqual([])
    }),
  )
})

describe('an interrupted drain', () => {
  it('holds its note for 10 minutes, then another run sends it once', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      await setEmail(tx, w, w.bua.id, BUA)
      await emailCreditNotes(await w.ctx(), { remittanceId })
      // The process "dies" inside the send: the promise never settles.
      let reached = () => {}
      const inSend = new Promise<void>((r) => {
        reached = r
      })
      const hung: Mailer = {
        send: () => {
          reached()
          return new Promise(() => {})
        },
        sendBatch: async () => [],
      }
      void drainOrganization({ db: tx, storage: w.storage, mailer: hung }, w.org.id)
      await inSend
      expect((await rows(tx, w.org.id))[0]).toMatchObject({ status: 'queued', due_in: 10 })
      const mailer = createMemoryTransport()
      await cron(tx, w, mailer)
      expect(mailer.messages).toEqual([])
      await makeDue(tx, w.org.id)
      await cron(tx, w, mailer)
      await cron(tx, w, mailer)
      expect(mailer.to(BUA)).toHaveLength(1)
    }),
  )

  it('Email again while a retry is being sent does not send the vendor a second copy', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      await setEmail(tx, w, w.bua.id, BUA)
      await emailCreditNotes(await w.ctx(), { remittanceId })
      const mailer = createMemoryTransport()
      const deps = { db: tx, storage: w.storage, mailer }
      mailer.failNext('transient')
      await drainOrganization(deps, w.org.id)
      await makeDue(tx, w.org.id)
      // While the retry is at the provider, someone presses Email again and its drain runs.
      let pressed = false
      const slow: Mailer = {
        send: async (m) => {
          if (!pressed) {
            pressed = true
            await emailCreditNotes(await w.ctx(), { remittanceId })
            await drainOrganization(deps, w.org.id)
          }
          return mailer.send(m)
        },
        sendBatch: mailer.sendBatch,
      }
      await drainOrganization({ ...deps, mailer: slow }, w.org.id)
      expect(mailer.to(BUA)).toHaveLength(1)
    }),
  )
})

describe('three emails a day', () => {
  it('counts Lagos days: yesterday’s 23:59 sends don’t count, today’s 00:01 do', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      await setEmail(tx, w, w.bua.id, BUA)
      const mailer = createMemoryTransport()
      const deps = { db: tx, storage: w.storage, mailer }
      const [note] = await rows(tx, w.org.id)
      const ids = [note?.id ?? '']
      for (let i = 0; i < 3; i++) {
        await emailCreditNotes(await w.ctx(), { remittanceId, ids })
        await drainOrganization(deps, w.org.id)
      }
      const move = async (offset: string) => {
        await tx.execute(sql`set local session_replication_role = replica`)
        await tx.execute(sql`update audit_events set created_at =
          (date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos')
            + ${offset}::interval
          where organization_id = ${w.org.id} and action = 'finance.wht_credit_note.emailed'`)
        await tx.execute(sql`set local session_replication_role = origin`)
      }
      await move('1 minute')
      await expect(emailCreditNotes(await w.ctx(), { remittanceId, ids })).rejects.toMatchObject({
        data: { reason: 'too_many_emails' },
      })
      await move('-1 minute')
      expect(await emailCreditNotes(await w.ctx(), { remittanceId, ids })).toMatchObject({
        queued: 1,
      })
    }),
  )
})

describe('the cron', () => {
  it('skips the organization without finance.tax and sends the other’s', T, () =>
    withRollback(async (tx) => {
      const on = await remitted(tx)
      const off = await remitted(tx)
      await setEmail(tx, on.w, on.w.bua.id, BUA)
      await setEmail(tx, off.w, off.w.bua.id, ROOF)
      await emailCreditNotes(await on.w.ctx(), { remittanceId: on.remittanceId })
      await emailCreditNotes(await off.w.ctx(), { remittanceId: off.remittanceId })
      await setOverride(tx, off.w.org, { kind: 'release', key: 'finance.tax', enabled: false })
      const mailer = createMemoryTransport()
      // Both worlds' stores are in memory; the sent one is `on`'s.
      const { code, out } = await cron(tx, on.w, mailer)
      expect(code).toBe(0)
      expect(out).toContain('Organizations without Taxes: 1.')
      expect(mailer.messages.map((m) => m.to)).toEqual([BUA])
      expect((await rows(tx, off.w.org.id))[0]?.status).toBe('queued')
    }),
  )

  it('by hand refuses no --by and a person who is not a super-admin', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      await setEmail(tx, w, w.bua.id, BUA)
      await emailCreditNotes(await w.ctx(), { remittanceId })
      const mailer = createMemoryTransport()
      const person = await createUser(tx, { twoFactorEnabled: true })
      const revoked = await createSuperAdmin(tx, {}, { revoked: true })
      for (const args of [[], ['--by', person.email], ['--by', w.org.owner.email]]) {
        expect((await cron(tx, w, mailer, args, false)).code, args.join(' ')).toBe(1)
      }
      expect((await cron(tx, w, mailer, ['--by', revoked.email], false)).code).toBe(1)
      expect(mailer.messages).toEqual([])
      const admin = await createSuperAdmin(tx)
      expect((await cron(tx, w, mailer, ['--by', admin.email], false)).code).toBe(0)
      expect(mailer.to(BUA)).toHaveLength(1)
    }),
  )
})

describe('who can download', () => {
  it('a viewer and a company-limited member can; no other company or organization', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      const [note] = await rows(tx, w.org.id)
      const id = note?.id ?? ''
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const mine = await createMember(tx, w.org, { role: 'finance', entityIds: [w.victoria.id] })
      const theirs = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const other = await taxesWorld(tx)
      const get = (user: typeof viewer.user) =>
        clientAs(tx, user, { storage: w.storage }).client.finance.taxes.creditNoteDownload({ id })
      await expect(get(viewer.user)).resolves.toMatchObject({ fileName: 'WHT-CN-0001.pdf' })
      await expect(get(mine.user)).resolves.toMatchObject({ fileName: 'WHT-CN-0001.pdf' })
      await expect(get(theirs.user)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(get(other.org.owner)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const as = clientAs(tx, viewer.user, { storage: w.storage }).client.finance.taxes
      await expect(as.emailCreditNotes({ remittanceId })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }),
  )
})

describe('numbering per company', () => {
  it('Parkview’s first real remittance issues WHT-CN-0001 after Victoria’s two', T, () =>
    withRollback(async (tx) => {
      const { w } = await remitted(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: '2026-11-30' })
      const accountId = await w.accountId('6100')
      const { id } = await sentAndApproved(
        w,
        tx,
        w.poBill({
          entityId: w.parkview.id,
          vendorId: w.roofing.id,
          purchaseOrderId: null,
          invoiceNumber: 'PV-1',
          invoiceTotal: '1000000.00',
          lines: [
            {
              kind: 'account',
              accountId,
              description: 'Parkview roof',
              amount: '1000000.00',
              vat: 'none',
              noVatReason: 'Not VAT registered',
              whtCategory: 'building_construction',
            },
          ],
        }),
      )
      await payAs(tx, w, await payInput(w, id, '1000000.00', { collectionAccountId: w.access }))
      const out = await remitAs(
        tx,
        w,
        remitIn(w, {
          ...nrsKey(w),
          entityId: w.parkview.id,
          collectionAccountId: w.access,
          expectedAmount: '20000.00',
          expectedCount: 1,
        }),
      )
      const list = await clientAs(tx, w.tunde.user).client.finance.taxes.creditNotes({
        remittanceId: out.remittanceId,
        page: 1,
        pageSize: 25,
      })
      expect(list.items.map((n) => n.number)).toEqual(['WHT-CN-0001'])
    }),
  )
})

describe('the printed figures', () => {
  it('PDF and email carry the snapshot’s kobo, two categories and an awkward name', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const name = 'Ọlá & Sons <Roofing> Ltd'
      await tx.execute(sql`update contacts set name = ${name}
        where organization_id = ${w.org.id} and id = ${w.roofing.id}`)
      const accountId = await w.accountId('6100')
      const line = (
        description: string,
        amount: string,
        whtCategory: 'supply_goods' | 'building_construction',
      ) => ({
        kind: 'account' as const,
        accountId,
        description,
        amount,
        vat: 'none' as const,
        noVatReason: 'Not VAT registered',
        whtCategory,
      })
      const { id } = await sentAndApproved(
        w,
        tx,
        w.poBill({
          vendorId: w.roofing.id,
          purchaseOrderId: null,
          invoiceNumber: 'KOBO-1',
          invoiceTotal: '2222222.22',
          lines: [
            line('Sheets', '1234567.89', 'supply_goods'),
            line('Fixing', '987654.33', 'building_construction'),
          ],
        }),
      )
      await payAs(tx, w, await payInput(w, id, '2222222.22'))
      // 24,691.36 + 19,753.09 = 44,444.45 more on top of the golden 892,000.00.
      const out = await remitAs(
        tx,
        w,
        remitIn(w, { expectedAmount: '936444.45', expectedCount: 3 }),
      )
      await setEmail(tx, w, w.roofing.id, ROOF)
      const { client, mailer } = clientAs(tx, w.tunde.user, { storage: w.storage })
      await client.finance.taxes.emailCreditNotes({ remittanceId: out.remittanceId })
      await drainsSettled()
      const note = (await rows(tx, w.org.id)).find((r) => r.snapshot.lines.length === 2)
      expect(note?.snapshot).toMatchObject({
        totalWht: '44444.45',
        totalBase: '2222222.22',
        payment: { settled: '2222222.22' },
      })
      const [m] = mailer.to(ROOF)
      const at = m?.attachments?.findIndex(
        (a) => a.name === `WHT-CN-${String(note?.number).padStart(4, '0')}.pdf`,
      )
      const text = pdfBytesText(
        m?.attachments?.[at ?? 0]?.content ?? new Uint8Array(),
      ).text.replace(/\s+/g, ' ')
      for (const part of [
        name,
        '₦44,444.45',
        '₦2,222,222.22',
        '₦24,691.36 on ₦1,234,567.89',
        '₦19,753.09 on ₦987,654.33',
      ]) {
        expect(text).toContain(part)
      }
      expect(m?.text).toContain('₦44,444.45')
      expect(m?.html).toContain('Ọlá &amp; Sons &lt;Roofing&gt; Ltd')
      expect(m?.html).not.toContain('<Roofing>')
    }),
  )
})

describe('a person’s tax ID when delivery fails', () => {
  it('is in no log, audit or stored row, through throws and refusals', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const out = await remitAs(
        tx,
        w,
        remitIn(w, {
          ...ogunKey(w),
          reference: 'OGIRS-1',
          expectedAmount: '40000.00',
          expectedCount: 1,
        }),
      )
      await setEmail(tx, w, w.roofer.id, ADE)
      await emailCreditNotes(await w.ctx(), { remittanceId: out.remittanceId })
      const logged: string[] = []
      const spies = [process.stdout, process.stderr].map((s) =>
        vi.spyOn(s, 'write').mockImplementation((chunk) => {
          logged.push(String(chunk))
          return true
        }),
      )
      const thrown: Mailer = {
        send: async (m) => {
          throw new Error(`refused ${m.to} ${ADE_TAX_ID}`)
        },
        sendBatch: async () => [],
      }
      try {
        await drainOrganization({ db: tx, storage: w.storage, mailer: thrown }, w.org.id)
        await makeDue(tx, w.org.id)
        const mailer = createMemoryTransport()
        mailer.failNext('rejected')
        await drainOrganization({ db: tx, storage: w.storage, mailer }, w.org.id)
      } finally {
        for (const s of spies) s.mockRestore()
      }
      expect(logged.join('')).toContain('WHT credit note email')
      const stored = await tx.execute<{ blob: string }>(sql`
        select coalesce((select jsonb_agg(to_jsonb(a))::text from audit_events a
            where a.organization_id = ${w.org.id} and a.action like 'finance.wht%'), '')
          || (select jsonb_agg(to_jsonb(n))::text from wht_credit_notes n
            where n.organization_id = ${w.org.id}) as blob`)
      const said = logged.join('') + (stored.rows[0]?.blob ?? '')
      expect(said).not.toContain(ADE_TAX_ID)
      expect(said).not.toContain(ADE_TAX_ID.replace(/\D/g, ''))
      expect(logged.join('')).not.toContain(ADE)
    }),
  )
})
