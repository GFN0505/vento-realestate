import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import { nextEntityNumbers } from '@/lib/counters'
import { memoryIo } from '@/platform/cli/io'
import { runCommand } from '@/platform/cli/run'
import { withRollback } from '@/test/db'
import { setStage } from '@/test/factories'
import { pdfBytesText } from '@/test/pdf-bytes'
import { clientAs } from '@/test/router-client'
import { payAs, payInput } from '../bills/bills.pay.test-world'
import {
  drainOrganization,
  drainsSettled,
  emailCreditNotes,
  MAX_EMAIL_ATTEMPTS,
} from './credit-note-send'
import {
  ADE_TAX_ID,
  accountBill,
  ogunKey,
  remitAs,
  remitIn,
  type TaxesWorld,
  taxesWorld,
} from './taxes.test-world'

// Credit notes after a remittance (Finance slice 10 plan §5, §9; decisions 0037, 0064, 0085): the
// list, the PDF stored once and signed on each download, and the email queue on the note's row:
// one email per vendor with their notes attached, sent after commit, retried with backoff by the
// 5-minute cron, at most 3 times a note a day. A person's TIN never leaves as more than ••••4821.

const T = { timeout: 120_000 }

const BUA_EMAIL = 'accounts@bua.example'
const ROOF_EMAIL = 'finance@lagosroofing.example'
const ADE_EMAIL = 'ade.okafor@example.com'

async function setEmail(tx: DbOrTx, w: TaxesWorld, contactId: string, email: string | null) {
  await tx.execute(sql`update contacts set email = ${email}
    where organization_id = ${w.org.id} and id = ${contactId}`)
}

type NoteRow = {
  id: string
  number: number
  vendor_id: string
  email_status: string
  email_attempts: number
  due_in: number | null
  emailed: boolean
  pdf_file_id: string | null
}

async function notes(tx: DbOrTx, w: TaxesWorld, remittanceId: string): Promise<NoteRow[]> {
  const r = await tx.execute<NoteRow>(sql`
    select id, number, vendor_id, email_status::text, email_attempts,
      round(extract(epoch from email_next_at - now()) / 60)::int as due_in,
      emailed_at is not null as emailed, pdf_file_id
    from wht_credit_notes where organization_id = ${w.org.id} and remittance_id = ${remittanceId}
    order by number`)
  return r.rows
}

async function audits(tx: DbOrTx, w: TaxesWorld, action: string) {
  const r = await tx.execute<{ target_id: string; metadata: unknown }>(sql`
    select target_id, metadata from audit_events
    where organization_id = ${w.org.id} and action = ${action} order by created_at, id`)
  return r.rows
}

/** December's NRS remittance with a second Lagos Roofing payment: 3 notes, 2 to Lagos Roofing. */
async function remitted(tx: DbOrTx) {
  const w = await taxesWorld(tx)
  const billId = await accountBill(tx, w, {
    number: 'LRC-2026-119',
    total: '5000000.00',
    vendorId: w.roofing.id,
  })
  await payAs(tx, w, await payInput(w, billId, '5000000.00'))
  const out = await remitAs(tx, w, remitIn(w, { expectedAmount: '992000.00', expectedCount: 3 }))
  return { w, remittanceId: out.remittanceId }
}

/** Makes every queued or failed note of the organization due now. */
async function makeDue(tx: DbOrTx, w: TaxesWorld) {
  await tx.execute(sql`update wht_credit_notes set email_next_at = now() - interval '1 second'
    where organization_id = ${w.org.id} and email_status in ('queued', 'failed')
      and email_next_at is not null`)
}

describe('a remittance’s credit notes', () => {
  it('lists them by number with their email state, and numbers per company', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      const page = await w
        .client()
        .finance.taxes.creditNotes({ remittanceId, page: 1, pageSize: 2 })
      expect(page).toMatchObject({ page: 1, pageSize: 2, total: 3 })
      expect(page.items).toEqual([
        {
          id: expect.any(String),
          number: 'WHT-CN-0001',
          vendor: 'BUA Distributors Ltd',
          vendorId: w.vendor.id,
          wht: '392000.00',
          email: 'not_sent',
          emailedAt: null,
          cancelled: false,
        },
        expect.objectContaining({ number: 'WHT-CN-0002', vendor: 'Lagos Roofing Co.' }),
      ])
      // Numbered per company (decision 0065): Parkview's first note is WHT-CN-0001 too.
      expect(await nextEntityNumbers(tx, w.org.id, w.parkview.id, 'wht_credit_note', 1)).toBe(1)
      expect(await nextEntityNumbers(tx, w.org.id, w.victoria.id, 'wht_credit_note', 1)).toBe(4)
    }),
  )
})

describe('downloading a credit note', () => {
  it('draws it once, stores it as a generated PDF and audits each link', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      const [first] = await notes(tx, w, remittanceId)
      if (!first) throw new Error('no note')
      const a = await w.client().finance.taxes.creditNoteDownload({ id: first.id })
      expect(a).toMatchObject({ fileName: 'WHT-CN-0001.pdf', url: expect.any(String) })
      const stored = (await notes(tx, w, remittanceId))[0]?.pdf_file_id
      expect(stored).toEqual(expect.any(String))
      const file = await tx.execute<{ purpose: string; content_type: string; name: string }>(sql`
        select purpose::text, content_type, original_name as name from files where id = ${stored}`)
      expect(file.rows[0]).toEqual({
        purpose: 'wht_credit_note_pdf',
        content_type: 'application/pdf',
        name: 'WHT-CN-0001.pdf',
      })
      await w.client().finance.taxes.creditNoteDownload({ id: first.id })
      expect((await notes(tx, w, remittanceId))[0]?.pdf_file_id).toBe(stored)
      const files = await tx.execute<{ n: number }>(sql`select count(*)::int as n from files
        where organization_id = ${w.org.id} and purpose = 'wht_credit_note_pdf'`)
      expect(files.rows[0]?.n).toBe(1)
      const links = await audits(tx, w, 'finance.wht_credit_note.link_issued')
      expect(links.map((l) => l.target_id)).toEqual([first.id, first.id])
    }),
  )

  it('is pdf_failed, changing nothing, when the note can’t be drawn', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      const [first] = await notes(tx, w, remittanceId)
      if (!first) throw new Error('no note')
      // A snapshot no renderer accepts (the frozen trigger is bypassed for the test only).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update wht_credit_notes set snapshot = '{"version": 9}'::jsonb
        where id = ${first.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(
        w.client().finance.taxes.creditNoteDownload({ id: first.id }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'pdf_failed' } })
      expect((await notes(tx, w, remittanceId))[0]?.pdf_file_id).toBeNull()
      expect(await audits(tx, w, 'finance.wht_credit_note.link_issued')).toEqual([])
    }),
  )
})

describe('emailing credit notes', () => {
  it(
    'sends one email per vendor with their notes attached, and no email without an address',
    T,
    () =>
      withRollback(async (tx) => {
        const { w, remittanceId } = await remitted(tx)
        await setEmail(tx, w, w.roofing.id, ROOF_EMAIL)
        const { client, mailer } = clientAs(tx, w.tunde.user, { storage: w.storage })
        const out = await client.finance.taxes.emailCreditNotes({ remittanceId })
        expect(out).toEqual({
          queued: 2,
          noEmail: 1,
          alreadySent: 0,
          notice: 'Emailing 2 credit notes · 1 vendor has no email address',
        })
        await drainsSettled()
        expect(mailer.messages).toHaveLength(1)
        const [m] = mailer.messages
        expect(m).toMatchObject({
          to: ROOF_EMAIL,
          tag: 'wht_credit_note',
          fromName: 'Victoria Gardens Dev. Ltd',
          subject: 'Withholding tax credit notes from Victoria Gardens Dev. Ltd · December 2026',
        })
        expect(m?.attachments?.map((a) => a.name)).toEqual(['WHT-CN-0002.pdf', 'WHT-CN-0003.pdf'])
        expect(m?.text).toContain('WHT-CN-0002: ₦500,000.00')
        expect(m?.text).not.toMatch(/Vento/)
        const rows = await notes(tx, w, remittanceId)
        expect(rows.map((r) => [r.number, r.email_status, r.emailed])).toEqual([
          [1, 'no_email', false],
          [2, 'sent', true],
          [3, 'sent', true],
        ])
        expect(rows.map((r) => r.pdf_file_id === null)).toEqual([true, false, false])
        const sent = await audits(tx, w, 'finance.wht_credit_note.emailed')
        expect(sent.map((a) => a.target_id)).toEqual([rows[1]?.id, rows[2]?.id])
        expect(JSON.stringify(sent)).not.toContain(ROOF_EMAIL)
        const page = await w
          .client()
          .finance.taxes.creditNotes({ remittanceId, page: 1, pageSize: 25 })
        expect(page.items.map((i) => [i.email, i.emailedAt !== null])).toEqual([
          ['no_email', false],
          ['sent', true],
          ['sent', true],
        ])
      }),
  )

  it('Email again sends a sent note once more, three times a day at most', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      await setEmail(tx, w, w.bua.id, BUA_EMAIL)
      await setEmail(tx, w, w.roofing.id, ROOF_EMAIL)
      const { client, mailer } = clientAs(tx, w.tunde.user, { storage: w.storage })
      await client.finance.taxes.emailCreditNotes({ remittanceId })
      await drainsSettled()
      expect(mailer.messages.map((m) => m.to)).toEqual([BUA_EMAIL, ROOF_EMAIL])
      // Nothing left to send: every note is sent already.
      expect(await client.finance.taxes.emailCreditNotes({ remittanceId })).toMatchObject({
        queued: 0,
        alreadySent: 3,
      })
      const [bua] = await notes(tx, w, remittanceId)
      if (!bua) throw new Error('no note')
      for (let i = 0; i < 2; i++) {
        expect(
          await client.finance.taxes.emailCreditNotes({ remittanceId, ids: [bua.id] }),
        ).toMatchObject({ queued: 1, noEmail: 0, alreadySent: 0 })
        await drainsSettled()
      }
      expect(mailer.to(BUA_EMAIL)).toHaveLength(3)
      await expect(
        client.finance.taxes.emailCreditNotes({ remittanceId, ids: [bua.id] }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'too_many_emails' },
        message: 'WHT-CN-0001 was emailed 3 times today. Try again tomorrow.',
      })
      expect((await notes(tx, w, remittanceId))[0]?.email_status).toBe('sent')
    }),
  )

  it('a failing transport backs off 1, 5, 30 and 120 minutes, then stops at five', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      await setEmail(tx, w, w.bua.id, BUA_EMAIL)
      await setEmail(tx, w, w.roofing.id, ROOF_EMAIL)
      const mailer = createMemoryTransport()
      const deps = { db: tx, storage: w.storage, mailer }
      await emailCreditNotes(await w.ctx(), { remittanceId })
      const waits: (number | null)[] = []
      for (let i = 0; i < MAX_EMAIL_ATTEMPTS; i++) {
        mailer.failNext('transient', 2)
        const t = await drainOrganization(deps, w.org.id)
        expect(t).toMatchObject({ sent: 0, failed: 3 })
        const [bua] = await notes(tx, w, remittanceId)
        expect(bua).toMatchObject({ email_status: 'failed', email_attempts: i + 1 })
        waits.push(bua?.due_in ?? null)
        await makeDue(tx, w)
      }
      expect(waits).toEqual([1, 5, 30, 120, null])
      // Stopped: the next run leaves it for a person to email again.
      expect(await drainOrganization(deps, w.org.id)).toMatchObject({ sent: 0, failed: 0 })
      expect(mailer.messages).toEqual([])
      // Email again starts it over.
      const again = await emailCreditNotes(await w.ctx(), { remittanceId })
      expect(again).toMatchObject({ queued: 3 })
      expect(await drainOrganization(deps, w.org.id)).toMatchObject({ sent: 3, emails: 2 })
    }),
  )

  it('the cron sends what an interrupted drain left, counts only', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      await setEmail(tx, w, w.bua.id, BUA_EMAIL)
      await emailCreditNotes(await w.ctx(), { remittanceId })
      // A drain claimed BUA's note and stopped: its 10-minute lease holds it, then runs out.
      await tx.execute(sql`update wht_credit_notes set email_next_at = now() + interval '10 minutes'
        where organization_id = ${w.org.id} and vendor_id = ${w.bua.id}`)
      const mailer = createMemoryTransport()
      const run = async () => {
        const io = memoryIo([])
        const code = await runCommand('finance', ['credit-notes-send'], {
          db: tx,
          io,
          operator: 'cron@api-1',
          mailer,
          storage: w.storage,
          now: () => new Date(),
          scheduled: true,
        })
        return { code, line: io.output.at(-1) ?? '' }
      }
      await run()
      expect(mailer.to(BUA_EMAIL)).toEqual([])
      await makeDue(tx, w)
      const { code, line } = await run()
      expect(code).toBe(0)
      expect(line).toMatch(
        /^Organizations: \d+\. Credit notes sent: [1-9]\d* in \d+ emails\. Failed: \d+\. No email address: \d+\. Organizations without Taxes: \d+\.$/,
      )
      expect(line).not.toMatch(/Victoria|BUA|WHT-CN/)
      expect(mailer.to(BUA_EMAIL)).toHaveLength(1)
      expect((await notes(tx, w, remittanceId))[0]?.email_status).toBe('sent')
    }),
  )

  it('needs a super-admin by hand', T, () =>
    withRollback(async (tx) => {
      const io = memoryIo([])
      const code = await runCommand('finance', ['credit-notes-send'], {
        db: tx,
        io,
        operator: 'someone@laptop',
        mailer: createMemoryTransport(),
        now: () => new Date(),
        scheduled: false,
      })
      expect(code).toBe(1)
    }),
  )

  it('leaves an organization’s notes queued while it hasn’t Taxes', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      await setEmail(tx, w, w.bua.id, BUA_EMAIL)
      await emailCreditNotes(await w.ctx(), { remittanceId })
      await setStage(tx, 'finance.tax', 'off')
      const mailer = createMemoryTransport()
      const deps = { db: tx, storage: w.storage, mailer }
      expect(await drainOrganization(deps, w.org.id)).toMatchObject({
        sent: 0,
        skippedOrganizations: 1,
      })
      expect(mailer.messages).toEqual([])
      expect((await notes(tx, w, remittanceId))[0]?.email_status).toBe('queued')
      await setStage(tx, 'finance.tax', 'internal')
      expect(await drainOrganization(deps, w.org.id)).toMatchObject({ sent: 1 })
    }),
  )

  it('refuses another organization’s remittance or a note not on it', T, () =>
    withRollback(async (tx) => {
      const { w, remittanceId } = await remitted(tx)
      const other = await taxesWorld(tx)
      const theirs = await remitAs(tx, other, remitIn(other))
      const [their] = await notes(tx, other, theirs.remittanceId)
      const c = w.client().finance.taxes
      await expect(c.emailCreditNotes({ remittanceId: theirs.remittanceId })).rejects.toMatchObject(
        { code: 'NOT_FOUND' },
      )
      await expect(
        c.emailCreditNotes({ remittanceId, ids: [their?.id ?? ''] }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(c.creditNoteDownload({ id: their?.id ?? '' })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        c.creditNotes({ remittanceId: theirs.remittanceId, page: 1, pageSize: 25 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }),
  )
})

describe('a person’s credit note', () => {
  it('never carries the whole tax ID: not the list, the PDF, the email or the audit', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const out = await remitAs(
        tx,
        w,
        remitIn(w, {
          ...ogunKey(w),
          reference: 'OGIRS-2027-0091',
          expectedAmount: '40000.00',
          expectedCount: 1,
        }),
      )
      await setEmail(tx, w, w.roofer.id, ADE_EMAIL)
      const { client, mailer } = clientAs(tx, w.tunde.user, { storage: w.storage })
      const list = await client.finance.taxes.creditNotes({
        remittanceId: out.remittanceId,
        page: 1,
        pageSize: 25,
      })
      const [note] = list.items
      if (!note) throw new Error('no note')
      await client.finance.taxes.creditNoteDownload({ id: note.id })
      await client.finance.taxes.emailCreditNotes({ remittanceId: out.remittanceId })
      await drainsSettled()
      const [m] = mailer.to(ADE_EMAIL)
      if (!m?.attachments?.[0]) throw new Error('no email')
      const pdf = pdfBytesText(m.attachments[0].content)
      expect(pdf.text).toContain('Ade Okafor · TIN ••••4821')
      expect(m.subject).toBe(
        'Withholding tax credit note from Victoria Gardens Dev. Ltd · December 2026',
      )
      const digits = ADE_TAX_ID.replace(/\D/g, '')
      const said = [
        JSON.stringify(list),
        pdf.text,
        pdf.metadata,
        m.subject,
        m.html,
        m.text,
        JSON.stringify(await audits(tx, w, 'finance.wht_credit_note.emailed')),
        JSON.stringify(await audits(tx, w, 'finance.wht_credit_note.link_issued')),
      ].join('\n')
      expect(said).not.toContain(ADE_TAX_ID)
      expect(said.replace(/\D/g, '')).not.toContain(digits)
    }),
  )
})
