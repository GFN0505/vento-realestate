import { creditNoteSnapshot, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { WhtCreditNoteDocument } from '@/documents/pdf/wht-credit-note'
import { createMemoryTransport } from '@/email/transports/memory'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { waitingJournals } from '@/modules/ledger/close/waiting'
import { settle } from '@/modules/ledger/ledger.test-world'
import { post } from '@/modules/ledger/seam'
import { withRollback } from '@/test/db'
import { createEntity } from '@/test/factories'
import { pdfText } from '@/test/pdf-text'
import { askReversal } from '../bills/bills-reversal.test-world'
import { financeOverview } from '../overview.service'
import { drainOrganization, emailCreditNotes } from './credit-note-send'
import {
  askRemittanceReversal,
  markEmailed,
  REMITTED_ON,
  remittedWorld,
  reverseRemittanceAs,
  WHY,
} from './taxes.reversal.test-world'
import { nrsKey, remitAs, remitIn } from './taxes.test-world'

// What a remittance's reversal does (decision 0086; Finance slice 10 plan §2 rule 12): its
// payments are to remit again and may be reversed or remitted afresh; its credit notes read
// cancelled and draw once more with the mark; the vendors emailed a note (by its `emailed` audit
// events) get one cancellation each; its notes are never emailed again; the close sees the
// waiting reversal and, as at a day before a later reversal, both remittances.

const T = { timeout: 120_000 }
const DEC = '2026-12'

const nrsOf = async (w: Awaited<ReturnType<typeof remittedWorld>>) => {
  const month = await w.client().finance.taxes.month({ entityId: w.victoria.id, month: DEC })
  return month.companies[0]?.periods.find((p) => p.key.authority === 'nrs')
}

const emailsOf = (w: Awaited<ReturnType<typeof remittedWorld>>) =>
  `update contacts set email = lower(replace(name, ' ', '')) || '@vendor.example'
    where organization_id = '${w.org.id}' and id in ('${w.bua.id}', '${w.roofing.id}')`

describe('a reversed remittance’s payments', () => {
  it('are to remit again, and can be remitted afresh with new credit notes', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await reverseRemittanceAs(tx, w)
      expect(await nrsOf(w)).toMatchObject({
        withheld: '892000.00',
        remitted: '0.00',
        left: '892000.00',
        leftCount: 2,
      })
      const payments = await w.client().finance.taxes.payments({
        ...nrsKey(w),
        page: 1,
        pageSize: 25,
      })
      expect(payments.items.map((p) => [p.remittance, p.creditNote])).toEqual([
        [null, null],
        [null, null],
      ])
      const start = await w.client().finance.taxes.remitStart(nrsKey(w))
      expect(start).toMatchObject({ amount: '892000.00', count: 2 })
      const again = await remitAs(
        tx,
        w,
        remitIn(w, { paidOn: REMITTED_ON, reference: 'NRS-WHT-AGAIN' }),
        lagosTodayIso(),
      )
      expect(again.creditNotes).toBe(2)
      const numbers = await tx.execute<{ number: number; remittance_id: string }>(sql`
        select number, remittance_id from wht_credit_notes
        where organization_id = ${w.org.id} order by number`)
      expect(numbers.rows.map((n) => [n.number, n.remittance_id === again.remittanceId])).toEqual([
        [1, false],
        [2, false],
        [3, true],
        [4, true],
      ])
      expect(await nrsOf(w)).toMatchObject({ remitted: '892000.00', left: '0.00' })
      // The live remittance is the new one: the payment can't be reversed again.
      await expect(askReversal({ ...w, billId: w.billId }, w.buaPayment)).rejects.toMatchObject({
        data: { reason: 'wht_remitted' },
        message: expect.stringContaining('ref NRS-WHT-AGAIN'),
      })
    }),
  )

  it('may be reversed once the remittance is', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await expect(askReversal({ ...w, billId: w.billId }, w.buaPayment)).rejects.toMatchObject({
        data: { reason: 'wht_remitted' },
      })
      await reverseRemittanceAs(tx, w)
      const bill = await w.client().finance.bills.get({ id: w.billId })
      expect(bill.payments[0]?.remittance).toBeNull()
      const { requestId } = await askReversal({ ...w, billId: w.billId }, w.buaPayment)
      expect(requestId).toEqual(expect.any(String))
    }),
  )

  it('come back in the Taxes due tile, with no last remittance', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const today = lagosTodayIso()
      expect((await financeOverview(await w.ctx(), {}, today)).taxesDue).toMatchObject({
        lastRemittedOn: REMITTED_ON,
      })
      await reverseRemittanceAs(tx, w)
      expect((await financeOverview(await w.ctx(), {}, today)).taxesDue).toMatchObject({
        next: { authority: 'nrs', amountNgn: '892000.00' },
        lastRemittedOn: null,
      })
    }),
  )
})

describe('a reversed remittance’s credit notes', () => {
  it('read cancelled, and the PDF draws once more with the mark; the original stays', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const notes = await w.client().finance.taxes.creditNotes({
        remittanceId: w.remittanceId,
        page: 1,
        pageSize: 25,
      })
      expect(notes.items.map((n) => n.cancelled)).toEqual([false, false])
      const id = notes.items[0]?.id ?? ''
      const first = await w.client().finance.taxes.creditNoteDownload({ id })
      expect(first.fileName).toBe('WHT-CN-0001.pdf')
      await reverseRemittanceAs(tx, w)
      const after = await w.client().finance.taxes.creditNotes({
        remittanceId: w.remittanceId,
        page: 1,
        pageSize: 25,
      })
      expect(after.items.map((n) => n.cancelled)).toEqual([true, true])
      const cancelled = await w.client().finance.taxes.creditNoteDownload({ id })
      expect(cancelled.fileName).toBe('WHT-CN-0001-cancelled.pdf')
      await w.client().finance.taxes.creditNoteDownload({ id })
      const files = await tx.execute<{ pdf: string | null; cancelled: string | null; n: number }>(
        sql`select pdf_file_id as pdf, cancelled_pdf_file_id as cancelled,
          (select count(*)::int from files f where f.organization_id = n.organization_id
            and f.purpose = 'wht_credit_note_pdf') as n
        from wht_credit_notes n where n.id = ${id}`,
      )
      const f = files.rows[0]
      expect(f?.pdf).toEqual(expect.any(String))
      expect(f?.cancelled).toEqual(expect.any(String))
      expect(f?.cancelled).not.toBe(f?.pdf)
      // Drawn once each: the original and the cancelled one.
      expect(f?.n).toBe(2)
      const snap = await tx.execute<{ snapshot: unknown }>(sql`
        select snapshot from wht_credit_notes where id = ${id}`)
      const s = creditNoteSnapshot.parse(snap.rows[0]?.snapshot)
      const text = pdfText(
        createElement(WhtCreditNoteDocument, {
          snapshot: s,
          logo: null,
          cancelled: { cancelledOn: '2027-01-20' },
        }),
      )
      expect(text).toContain('Cancelled on 20 Jan 2027 · the remittance was reversed')
      expect(
        pdfText(createElement(WhtCreditNoteDocument, { snapshot: s, logo: null })),
      ).not.toContain('Cancelled')
    }),
  )

  it('are never emailed again: emailing is refused, and nothing queued is sent', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await tx.execute(sql.raw(emailsOf(w)))
      // Queued for email, not yet sent, when the reversal lands.
      await emailCreditNotes(await w.ctx(), { remittanceId: w.remittanceId })
      await reverseRemittanceAs(tx, w)
      const ids = await tx.execute<{ id: string; s: string }>(sql`
        select id, email_status::text as s from wht_credit_notes
        where organization_id = ${w.org.id} order by number`)
      expect(ids.rows.map((r) => r.s)).toEqual(['not_sent', 'not_sent'])
      for (const input of [
        { remittanceId: w.remittanceId },
        { remittanceId: w.remittanceId, ids: [ids.rows[0]?.id ?? ''] },
      ]) {
        await expect(w.client().finance.taxes.emailCreditNotes(input)).rejects.toMatchObject({
          code: 'CONFLICT',
          data: { reason: 'remittance_reversed' },
          message:
            'December 2026 WHT to the NRS was reversed, so its credit notes are cancelled and can’t be emailed.',
        })
      }
      // Even a note put back in the queue by hand is never claimed.
      await tx.execute(sql`update wht_credit_notes set email_status = 'queued',
        email_next_at = now() - interval '1 minute' where organization_id = ${w.org.id}`)
      const mailer = createMemoryTransport()
      const t = await drainOrganization({ db: tx, storage: w.storage, mailer }, w.org.id)
      expect(t).toMatchObject({ sent: 0, emails: 0 })
      expect(mailer.messages).toEqual([])
    }),
  )

  it('tells each vendor emailed a note once, found by its emailed events', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await tx.execute(sql.raw(emailsOf(w)))
      const sent = await markEmailed(tx, w, w.remittanceId, [1])
      // Email again put note 1 back in the queue: its status no longer says it was sent.
      await tx.execute(sql`update wht_credit_notes set email_status = 'queued',
        email_next_at = now(), emailed_at = null where id = ${sent[0]?.id ?? ''}`)
      // Note 2's status says sent, with no emailed event: never emailed by Vento.
      await tx.execute(sql`update wht_credit_notes set email_status = 'sent', emailed_at = now()
        where organization_id = ${w.org.id} and number = 2`)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      const asked = await tx.execute<{ after: string }>(sql`
        select c->>'after' as after
        from approval_requests, jsonb_array_elements(summary->'changes') c
        where id = ${requestId} and c->>'field' = 'Credit notes'`)
      expect(asked.rows[0]?.after).toBe(
        'WHT-CN-0001 to WHT-CN-0002 are cancelled; 1 was emailed and its vendor is told',
      )
      const { approveAs } = await import('../bills/bills.approve.test-world')
      const out = await approveAs(await w.ctx(w.org.owner), requestId)
      await settle(tx)
      const told = out.emails.filter((e) => e.tag === 'wht_credit_note_cancelled')
      const vendor = sent[0]?.vendor_id === w.bua.id ? 'buadistributorsltd' : 'lagosroofingco.'
      expect(told.map((e) => [e.to, e.subject])).toEqual([
        [
          `${vendor}@vendor.example`,
          'Withholding tax credit note WHT-CN-0001 cancelled · Victoria Gardens Dev. Ltd',
        ],
      ])
      expect(told[0]?.text).toContain('WHT-CN-0001 we sent you for December 2026 is cancelled')
      expect(told[0]?.attachments).toBeUndefined()
      const audit = await tx.execute<{ told: string }>(sql`
        select metadata->>'vendorsTold' as told from audit_events
        where organization_id = ${w.org.id} and action = 'finance.wht_credit_note.cancelled'`)
      expect(audit.rows).toEqual([{ told: '1' }])
    }),
  )

  it('tells a vendor whose note was being sent at that moment', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await tx.execute(sql.raw(emailsOf(w)))
      // Claimed by a drain and marked as being sent; note 1 only claimed.
      await tx.execute(sql`update wht_credit_notes set email_status = 'queued',
        email_next_at = now() + interval '10 minutes',
        email_sending_at = case when number = 2 then clock_timestamp() end
        where organization_id = ${w.org.id}`)
      const out = await reverseRemittanceAs(tx, w)
      expect(out.emails.filter((e) => e.tag === 'wht_credit_note_cancelled')).toHaveLength(1)
      const n = await tx.execute<{ s: string; next: string | null; sending: string | null }>(sql`
        select email_status::text as s, email_next_at::text as next,
          email_sending_at::text as sending
        from wht_credit_notes where organization_id = ${w.org.id} order by number`)
      // Both stopped: the lease is gone, so that drain's mark is refused.
      expect(n.rows).toEqual([
        { s: 'not_sent', next: null, sending: null },
        { s: 'not_sent', next: null, sending: null },
      ])
      const cancelled = await tx.execute<{ m: Record<string, unknown> }>(sql`
        select metadata as m from audit_events where organization_id = ${w.org.id}
          and action = 'finance.wht_credit_note.cancelled'`)
      expect(cancelled.rows[0]?.m).toMatchObject({ vendorsTold: 1, requeueStopped: 2 })
    }),
  )

  it('says how many vendors couldn’t be told, naming them in the audit', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await tx.execute(sql.raw(emailsOf(w)))
      const sent = await markEmailed(tx, w, w.remittanceId)
      // One vendor's email address was removed after its note went.
      const gone = sent.find((n) => n.number === 1)
      await tx.execute(sql`update contacts set email = null where id = ${gone?.vendor_id ?? ''}`)
      const out = await reverseRemittanceAs(tx, w)
      expect(out.emails.filter((e) => e.tag === 'wht_credit_note_cancelled')).toHaveLength(1)
      const done = await out.afterCommit?.({
        db: tx,
        mailer: createMemoryTransport(),
        organizationId: w.org.id,
      })
      expect(done?.notice).toContain('· 1 vendor couldn’t be told: no email address on file now')
      const audit = await tx.execute<{ m: Record<string, unknown> }>(sql`
        select metadata as m from audit_events where organization_id = ${w.org.id}
          and action = 'finance.wht_credit_note.cancelled'`)
      expect(audit.rows[0]?.m).toMatchObject({
        vendorsTold: 1,
        vendorsUntold: 1,
        untoldVendorIds: [gone?.vendor_id],
        untoldNotes: ['WHT-CN-0001'],
      })
    }),
  )

  it('tells nobody when no note was emailed', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const out = await reverseRemittanceAs(tx, w)
      expect(out.emails.filter((e) => e.tag === 'wht_credit_note_cancelled')).toEqual([])
    }),
  )
})

describe('the close and a remittance’s reversal', () => {
  it('a reversal of a remittance paid in an ended month is a note on that month only', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      // November's WHT paid in November (forced past the guards): a month that can be locked.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update wht_remittances set period_month = '2026-11-01',
          paid_on = '2026-11-25'
        where organization_id = ${w.org.id} and id = ${w.remittanceId}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const nov = { from: '2026-11-01', through: '2026-11-30' }
      const listed = await waitingJournals(tx, w.org.id, w.victoria.id, nov)
      expect(listed.rows).toEqual([
        expect.objectContaining({ kind: 'remittance_reversal', requestId, on: '2026-11-25' }),
      ])
      expect(listed).toMatchObject({ more: 0, moreBills: 0 })
      const dec = { from: '2026-12-01', through: '2026-12-31' }
      expect((await waitingJournals(tx, w.org.id, w.victoria.id, dec)).rows).toEqual([])
    }),
  )

  it('lists a reversal waiting with its remittance’s month', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx, { ade: true })
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      const list = await closeChecklistOf(await w.ctx(w.org.owner), {
        entityId: w.victoria.id,
        through: '2026-12-31',
      })
      expect(list.waiting).toContainEqual({
        kind: 'remittance_reversal',
        on: REMITTED_ON,
        description:
          'Reversal of WHT remittance · December 2026 · NRS · ref NRS-WHT-2027-01-0048817',
        requestId,
        draftId: null,
        entryId: null,
      })
      // Beyond the rows shown it counts with the journals (its mirror waits), never as a bill.
      await askReversal({ ...w, billId: w.ade?.billId ?? '' }, w.ade?.paymentId ?? '')
      const over = await waitingJournals(tx, w.org.id, w.victoria.id, list.span, 1)
      expect(over.more).toBe(1)
      expect(over.moreBills).toBe(over.rows[0]?.kind === 'payment_reversal' ? 0 : 1)
    }),
  )

  it(
    'as at a day before a later reversal, both remittances count and the control pair agrees',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await remittedWorld(tx)
        // Reversed on 5 Jan 2027, after December's end, written as the approval would (its
        // request stands in; the day is past today's, so it is written with the guards off).
        const req = await tx.execute<{ id: string }>(sql`
        insert into approval_requests (organization_id, action_key, module, entity_id,
          subject_type, subject_id, payload, summary, reason, maker_member_id, maker_user_id,
          maker_name, status, step_count, policy, expires_at, decided_at)
        values (${w.org.id}, 'finance.wht_remittance.reverse', 'finance', ${w.victoria.id},
          'wht_remittance', ${w.remittanceId}, '{}'::jsonb, '{}'::jsonb, ${WHY},
          ${w.tunde.member.id}, ${w.tunde.user.id}, 'Tunde Bakare', 'approved', 1, 'test',
          now() + interval '1 day', now())
        returning id`)
        await tx.execute(sql`set local session_replication_role = replica`)
        await tx.execute(sql`insert into wht_remittance_reversals (organization_id, entity_id,
          remittance_id, reason, reversed_on, approval_request_id, asked_by_user_id,
          reversed_by_user_id)
        values (${w.org.id}, ${w.victoria.id}, ${w.remittanceId}, ${WHY}, '2027-01-05',
          ${req.rows[0]?.id ?? ''}, ${w.tunde.user.id}, ${w.org.owner.id})`)
        await tx.execute(sql`set local session_replication_role = origin`)
        await post(
          tx,
          { organizationId: w.org.id, userId: w.tunde.user.id, name: 'Tunde Bakare' },
          { source: 'wht_remittance', id: w.remittanceId, event: 'reversed' },
        )
        // Recorded again in its place, dated 20 Dec.
        await remitAs(
          tx,
          w,
          remitIn(w, { paidOn: REMITTED_ON, reference: 'NRS-AGAIN' }),
          lagosTodayIso(),
        )
        const list = await closeChecklistOf(await w.ctx(w.org.owner), {
          entityId: w.victoria.id,
          through: '2026-12-31',
        })
        expect(list.items.find((i) => i.key === 'wht_payable')).toMatchObject({ state: 'done' })
        expect(list.items.find((i) => i.key === 'wht_to_remit')).toMatchObject({
          state: 'done',
          amount: '0.00',
        })
        // As at the reversal's day, one remittance counts: the pair still agrees.
        const jan = await closeChecklistOf(await w.ctx(w.org.owner), {
          entityId: w.victoria.id,
          through: '2027-01-31',
        })
        expect(jan.items.find((i) => i.key === 'wht_payable')).toMatchObject({ state: 'done' })
      }),
  )
})

describe('archiving a company while a remittance’s reversal waits', () => {
  it('is refused until the request ends; archived, nothing can be reversed', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await createEntity(tx, w.org, { name: 'Parkview Homes Ltd' })
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      const archive = () => w.client(w.org.owner).entities.archive({ id: w.victoria.id })
      await expect(archive()).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'wht_reversal_waiting' },
        message:
          'Victoria Gardens Dev. Ltd has a WHT remittance reversal waiting for approval. Approve, reject or cancel it in Approvals before archiving the company.',
      })
      await w.client().approvals.cancel({ id: requestId })
      await expect(archive()).rejects.toMatchObject({
        data: { reason: expect.not.stringMatching('wht_reversal_waiting') },
      })
      // Archived (its open PO aside, as that refusal isn't what's tested here):
      await tx.execute(sql`update entities set status = 'archived', archived_at = now(),
          archived_by_user_id = ${w.org.owner.id}
        where organization_id = ${w.org.id} and id = ${w.victoria.id}`)
      const nrs = await nrsOf(w)
      expect(nrs?.remittances).toHaveLength(1)
      expect(nrs?.can.reverse).toBe(false)
    }),
  )
})
