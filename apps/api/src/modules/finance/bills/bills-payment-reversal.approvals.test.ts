import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { approveAs, noMail } from './bills.approve.test-world'
import { PAID_ON, payAs, payInput, TOTAL } from './bills.pay.test-world'
import {
  askReversal,
  HALF,
  paidWorld,
  paymentEntryOf,
  requestOf,
  reversalRows,
  WHY,
} from './bills-reversal.test-world'

// Reversing a bill payment is maker-checker (decision 0084, Finance slice 9 plan §5 "Reverse
// payment"), through bills.reversePayment and the approvals engine: no rule refuses; a rule waits
// and changes nothing; neither the asker nor whoever recorded the payment approves; the last
// approval writes the reversal, posts the exact mirror on its Lagos day and moves the bill back;
// rejections, a second ask, a change or a locked month since; and nobody outside reaches it.

const T = { timeout: 120_000 }

/** The last day of the current Lagos month, so that today is locked. */
function monthEnd() {
  const [y, m] = lagosTodayIso().split('-').map(Number)
  return new Date(Date.UTC(y ?? 0, m ?? 0, 0)).toISOString().slice(0, 10)
}

describe('finance.bill_payment.reverse: asking', () => {
  it('refuses with no rule: the payment stays live and no request is saved', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      await tx.execute(sql`delete from approval_rules where organization_id = ${w.org.id}
        and action_key = 'finance.bill_payment.reverse'`)
      const { version } = await w.billRow(w.billId)
      await expect(
        w.client().finance.bills.reversePayment({
          paymentId: w.paymentId,
          billVersion: version,
          reason: WHY,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_rule' } })
      expect(await w.billRow(w.billId)).toMatchObject({ status: 'paid', version })
    }),
  )

  it('waits for approval and changes nothing on the bill or in the books', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const { out, requestId, version } = await askReversal(w, w.paymentId)
      expect(out.notice).toMatch(/^Sent to .+ for approval$/)
      expect(out.bill).toMatchObject({ status: 'paid', version, outstanding: '0.00' })
      expect(out.bill.payments[0]?.reversal).toEqual({
        state: 'waiting',
        reason: WHY,
        by: 'Tunde Bakare',
        on: null,
        entry: null,
        requestId,
      })
      const asked = out.bill.history.find((e) => e.kind === 'payment_reversal_asked')
      expect(asked).toMatchObject({ by: 'Tunde Bakare', amount: TOTAL })
      expect(await paymentEntryOf(tx, w.org.id, w.paymentId, 'reversed')).toEqual([])
      expect(await reversalRows(tx, w.org.id, w.paymentId)).toEqual([])
      const r = await tx.execute<{ title: string; amount: string; subject_type: string }>(sql`
        select summary->>'title' as title, amount::text, subject_type from approval_requests
        where id = ${requestId}`)
      expect(r.rows[0]).toEqual({
        title: 'Reverse the 20 Dec 2026 payment on BILL-0001 · BUA Distributors Ltd',
        amount: TOTAL,
        subject_type: 'bill_payment',
      })
      const changes = await tx.execute<{ field: string; after: string }>(sql`
        select c->>'field' as field, c->>'after' as after
        from approval_requests, jsonb_array_elements(summary->'changes') c where id = ${requestId}`)
      expect(changes.rows).toEqual(
        expect.arrayContaining([
          { field: 'You owe BUA Distributors Ltd', after: '₦21,070,000.00 goes back on' },
          { field: 'WHT payable', after: '₦392,000.00 comes off what is owed to the NRS' },
        ]),
      )
    }),
  )

  it('refuses a second ask while one waits, a stale version and a reversed payment', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const { requestId, version } = await askReversal(w, w.paymentId)
      const again = (billVersion: number) =>
        w.client(w.org.owner).finance.bills.reversePayment({
          paymentId: w.paymentId,
          billVersion,
          reason: 'Typed twice.',
        })
      await expect(again(version)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'reversal_pending', requestId },
      })
      await w.client().approvals.cancel({ id: requestId })
      // Cancelled by its asker: nothing said under the payment.
      const after = await w.client().finance.bills.get({ id: w.billId })
      expect(after.payments[0]?.reversalEnded).toBeNull()
      await expect(again(version - 1)).rejects.toMatchObject({ data: { reason: 'stale' } })
      await approveAs(await w.ctx(w.org.owner), (await askReversal(w, w.paymentId)).requestId)
      await settle(tx)
      await expect(again(version + 1)).rejects.toMatchObject({
        data: { reason: 'payment_reversed' },
        message: 'The 20 Dec 2026 payment on BILL-0001 is already reversed.',
      })
    }),
  )

  it('refuses when today is in a locked month: the mirror would post today', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      await lockBooksForTest(tx, w.org, w.victoria.id, monthEnd())
      const { version } = await w.billRow(w.billId)
      await expect(
        w.client().finance.bills.reversePayment({
          paymentId: w.paymentId,
          billVersion: version,
          reason: WHY,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'books_locked' } })
    }),
  )

  it('refuses with nobody else to approve: the owner recorded it and Tunde asks', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx, { by: 'owner' })
      const { version } = await w.billRow(w.billId)
      await expect(
        w.client().finance.bills.reversePayment({
          paymentId: w.paymentId,
          billVersion: version,
          reason: WHY,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_approver' } })
    }),
  )

  it('asks for a payment beyond the 100 the bill’s page lists', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx, { settle: HALF })
      // 100 earlier one-kobo copies, written with the guards off: only the list's order matters.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`
        insert into bill_payments (organization_id, entity_id, bill_id, vendor_id, paid_on,
          collection_account_id, settled, wht_amount, bank_amount, settles_rest, payee_kind,
          payee_resident, payee_state, payee_has_tax_id, payee_tax_id_last4, payee_small_declared,
          payer_small_company, small_limit_rule_id, request_key, recorded_by_user_id)
        select organization_id, entity_id, bill_id, vendor_id, paid_on - 1, collection_account_id,
          0.01, 0, 0.01, false, payee_kind, payee_resident, payee_state, payee_has_tax_id,
          payee_tax_id_last4, payee_small_declared, payer_small_company, small_limit_rule_id,
          gen_random_uuid(), recorded_by_user_id
        from bill_payments, generate_series(1, 100) where id = ${w.paymentId}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const { version } = await w.billRow(w.billId)
      const out = await w.client().finance.bills.reversePayment({
        paymentId: w.paymentId,
        billVersion: version,
        reason: WHY,
      })
      expect(out.bill.payments.map((p) => p.id)).not.toContain(w.paymentId)
      const asked = await tx.execute<{ field: string; after: string }>(sql`
        select c->>'field' as field, c->>'after' as after
        from approval_requests q, jsonb_array_elements(q.summary->'changes') c
        where q.subject_id = ${w.paymentId} and q.status = 'pending'`)
      expect(asked.rows).toContainEqual({ field: 'Settled', after: '₦10,535,000.00' })
    }),
  )
})

describe('finance.bill_payment.reverse: deciding', () => {
  it('keeps the asker and whoever recorded the payment from approving it', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx, { by: 'owner' })
      const aisha = await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
      const { requestId } = await askReversal(w, w.paymentId)
      await expect(approveAs(await w.ctx(w.tunde.user), requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'own_request' },
      })
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      expect((await w.billRow(w.billId)).status).toBe('paid')
      await approveAs(await w.ctx(aisha.user), requestId)
      await settle(tx)
      expect((await w.billRow(w.billId)).status).toBe('approved')
    }),
  )

  it('the last approval reverses it: the exact mirror today, the bill approved again', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const before = await w.billRow(w.billId)
      const { requestId } = await askReversal(w, w.paymentId)
      const out = await approveAs(await w.ctx(w.org.owner), requestId)
      await settle(tx)
      expect(await out.afterCommit?.({ db: tx, mailer: noMail, organizationId: w.org.id })).toEqual(
        {
          notice: expect.stringMatching(
            /^Payment on BILL-0001 reversed · JE-\d{4} reverses JE-\d{4}$/,
          ),
        },
      )
      const paid = await paymentEntryOf(tx, w.org.id, w.paymentId, 'paid')
      const mirror = await paymentEntryOf(tx, w.org.id, w.paymentId, 'reversed')
      expect(mirror.map((l) => [l.code, l.debit, l.credit, l.contact])).toEqual(
        paid.map((l) => [l.code, l.credit, l.debit, l.contact]),
      )
      expect(mirror[0]).toMatchObject({
        entry_date: lagosTodayIso(),
        reverses: paid[0]?.id,
        reason: WHY,
        description: 'Reversal of payment on BILL-0001 · BUA Distributors Ltd',
      })
      expect(await reversalRows(tx, w.org.id, w.paymentId)).toEqual([
        {
          reversed_on: lagosTodayIso(),
          reason: WHY,
          asked_by: w.tunde.user.id,
          reversed_by: w.org.owner.id,
        },
      ])
      const bill = await w.client().finance.bills.get({ id: w.billId })
      expect(bill).toMatchObject({ status: 'approved', version: before.version + 1, paid: '0.00' })
      expect(bill.outstanding).toBe(TOTAL)
      expect(bill.payments[0]?.reversal).toMatchObject({
        state: 'reversed',
        by: w.org.owner.name,
        on: lagosTodayIso(),
        requestId,
      })
      expect(bill.history.find((e) => e.kind === 'payment_reversed')).toMatchObject({
        by: w.org.owner.name,
        amount: TOTAL,
      })
      const audit = await tx.execute<{ actor_name: string; maker: string }>(sql`
        select actor_name, metadata->'maker'->>'name' as maker from audit_events
        where target_id = ${w.billId} and action = 'finance.bill_payment.reversed'`)
      expect(audit.rows).toEqual([{ actor_name: w.org.owner.name, maker: 'Tunde Bakare' }])
      expect((await requestOf(tx, requestId))?.status).toBe('approved')
    }),
  )

  it('reversing one of two payments leaves the bill part paid', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx, { settle: HALF })
      const rest = await payAs(tx, w, await payInput(w, w.billId, HALF), PAID_ON)
      expect(rest.bill.status).toBe('paid')
      const { requestId } = await askReversal(w, rest.paymentId)
      await approveAs(await w.ctx(w.org.owner), requestId)
      await settle(tx)
      const bill = await w.client().finance.bills.get({ id: w.billId })
      expect(bill).toMatchObject({ status: 'part_paid', paid: HALF, outstanding: HALF })
    }),
  )

  it('reversing the first of two leaves it part paid, and the rest can be paid again', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx, { settle: HALF })
      await payAs(tx, w, await payInput(w, w.billId, HALF), PAID_ON)
      const { requestId } = await askReversal(w, w.paymentId)
      await approveAs(await w.ctx(w.org.owner), requestId)
      await settle(tx)
      expect(await w.client().finance.bills.get({ id: w.billId })).toMatchObject({
        status: 'part_paid',
        outstanding: HALF,
      })
      const again = await payAs(tx, w, await payInput(w, w.billId, HALF), PAID_ON)
      expect(again.bill).toMatchObject({ status: 'paid', paid: TOTAL, outstanding: '0.00' })
    }),
  )

  it('a rejection leaves the payment live, with the comment in the history', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const { requestId } = await askReversal(w, w.paymentId)
      await decide(
        await w.ctx(w.org.owner),
        { requestId, decision: 'reject', comment: 'The bank confirmed it.' },
        approvalPlugins(),
      )
      const bill = await w.client().finance.bills.get({ id: w.billId })
      expect(bill.status).toBe('paid')
      expect(bill.payments[0]?.reversal).toBeNull()
      // Said under the payment too, with who rejected it and why.
      expect(bill.payments[0]?.reversalEnded).toEqual({
        how: 'rejected',
        by: w.org.owner.name,
        comment: 'The bank confirmed it.',
      })
      expect(bill.history.at(-1)).toMatchObject({
        kind: 'payment_reversal_ended',
        by: w.org.owner.name,
        note: 'The bank confirmed it.',
        ended: 'rejected',
        amount: TOTAL,
      })
    }),
  )

  it('a payment since the ask moves the bill: the request expires saying so', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx, { settle: HALF })
      const { requestId } = await askReversal(w, w.paymentId)
      await payAs(tx, w, await payInput(w, w.billId, HALF), PAID_ON)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect(await requestOf(tx, requestId)).toMatchObject({
        status: 'expired',
        ended_reason: 'stale',
        note: 'BILL-0001 changed after this reversal was asked. Check the bill and ask again.',
      })
      expect(await reversalRows(tx, w.org.id, w.paymentId)).toEqual([])
      const bill = await w.client().finance.bills.get({ id: w.billId })
      expect(bill.payments.find((p) => p.id === w.paymentId)?.reversalEnded).toMatchObject({
        how: 'out_of_date',
      })
    }),
  )

  it('a month locked since the ask expires the request with the lock words', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const { requestId } = await askReversal(w, w.paymentId)
      await lockBooksForTest(tx, w.org, w.victoria.id, monthEnd())
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      expect((await requestOf(tx, requestId))?.note).toMatch(/lock/i)
      expect((await w.billRow(w.billId)).status).toBe('paid')
      expect(await paymentEntryOf(tx, w.org.id, w.paymentId, 'reversed')).toEqual([])
    }),
  )

  it('an account switched off since the ask expires the request', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const { requestId } = await askReversal(w, w.paymentId)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update ledger_account_companies set switched_off_at = now(),
          switched_off_by_user_id = ${w.org.owner.id}
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}
          and account_id = (select id from ledger_accounts
            where organization_id = ${w.org.id} and code = '2310')`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      expect((await requestOf(tx, requestId))?.note).toMatch(
        /^2310 .+ is archived or switched off for .+, so the payment on BILL-0001 can’t be reversed/,
      )
    }),
  )
})

describe('finance.bill_payment.reverse: who may ask', () => {
  it('a viewer and sales are refused; another organization and company get NOT_FOUND', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const { version } = await w.billRow(w.billId)
      const ask = (user: Parameters<typeof w.client>[0]) =>
        w.client(user).finance.bills.reversePayment({
          paymentId: w.paymentId,
          billVersion: version,
          reason: WHY,
        })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const sales = await createMember(tx, w.org, { role: 'sales' })
      for (const m of [viewer, sales]) {
        await expect(ask(m.user)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      }
      const other = await createOrganization(tx)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      for (const user of [other.owner, kemi.user]) {
        await expect(ask(user)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      const { requestId } = await askReversal(w, w.paymentId)
      await expect(approveAs(await w.ctx(kemi.user), requestId)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        approveAs(await contextFor(tx, other.owner, other), requestId),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await w.billRow(w.billId)).status).toBe('paid')
    }),
  )
})
