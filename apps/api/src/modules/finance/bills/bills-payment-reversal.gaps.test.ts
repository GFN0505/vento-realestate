import { lagosTodayIso, replayedReversedNotice } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { financeHome } from '../home.service'
import { financeOverview } from '../overview.service'
import { approveAs, sentAndApproved } from './bills.approve.test-world'
import { PAID_ON, payAs, payInput, paymentEntry, TOTAL, whtRows } from './bills.pay.test-world'
import {
  askReversal,
  type PaidWorld,
  paidWorld,
  paymentEntryOf,
  requestOf,
  reverseAs,
  WHY,
} from './bills-reversal.test-world'

// Cases round a payment reversal (decision 0084) beside the approval, effect, guard and race
// files: the small-company month after a reversed exemption, a state's WHT, three payments, the
// recorder, a member limited to projects, an account switched off and the same request key again.

const T = { timeout: 120_000 }

// Bases are the bill's net (19,600,000 of 21,070,000): these settle 1,500,000 and 600,000.
const SETTLE_15 = '1612500.00'
const SETTLE_06 = '645000.00'

const switchOff = async (tx: DbOrTx, w: PaidWorld, where: ReturnType<typeof sql>) => {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update ledger_account_companies set switched_off_at = now(),
      switched_off_by_user_id = ${w.org.owner.id}
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}
      and account_id in (select id from ledger_accounts
        where organization_id = ${w.org.id} and ${where})`)
  await tx.execute(sql`set local session_replication_role = origin`)
}

/** A small company (₦2,000,000.00 a month in 2026) that paid ₦1,500,000.00 base, exempt. */
async function exemptWorld(tx: DbOrTx) {
  const w = await paidWorld(tx, { settle: '1000.00' })
  await reverseAs(w)
  await settle(tx)
  await tx.execute(sql`update books_settings set wht_small_company = true
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
  const first = await payAs(tx, w, await payInput(w, w.billId, SETTLE_15))
  const pay = async (amount: string) => payAs(tx, w, await payInput(w, w.billId, amount), PAID_ON)
  const wht = async (id: string) => (await whtRows(tx, w.org.id, id))[0]
  return { ...w, firstId: first.paymentId, pay, wht }
}

describe('the small-company month after a reversal', () => {
  it('without a reversal, the second payment crosses the limit and carries WHT', T, () =>
    withRollback(async (tx) => {
      const w = await exemptWorld(tx)
      expect(await w.wht(w.firstId)).toMatchObject({
        base: '1500000.00',
        amount: '0.00',
        exemption: 'small_payer',
      })
      const next = await w.pay(SETTLE_06)
      expect(await w.wht(next.paymentId)).toMatchObject({
        base: '600000.00',
        amount: '12000.00',
        exemption: null,
      })
    }),
  )

  it('a reversed exempt payment leaves the month, so the next is exempt again', T, () =>
    withRollback(async (tx) => {
      const w = await exemptWorld(tx)
      await reverseAs(w, w.firstId)
      await settle(tx)
      const next = await w.pay(SETTLE_06)
      expect(await w.wht(next.paymentId)).toMatchObject({
        base: '600000.00',
        amount: '0.00',
        exemption: 'small_payer',
      })
    }),
  )

  it('reversing the first leaves the later payment’s WHT as recorded', T, () =>
    withRollback(async (tx) => {
      const w = await exemptWorld(tx)
      const second = await w.pay(SETTLE_06)
      await reverseAs(w, w.firstId)
      await settle(tx)
      expect(await w.wht(second.paymentId)).toMatchObject({ amount: '12000.00' })
      // 600,000 live + 600,000 is under the limit again.
      const third = await w.pay(SETTLE_06)
      expect(await w.wht(third.paymentId)).toMatchObject({ exemption: 'small_payer' })
    }),
  )
})

describe('a state’s WHT', () => {
  it('mirrors 2315 and says which state it comes off', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      await tx.execute(sql`update vendor_profiles set tax_state = 'Ogun'
        where organization_id = ${w.org.id} and contact_id = ${w.roofer.id}`)
      const { id } = await sentAndApproved(
        w,
        tx,
        w.poBill({
          vendorId: w.roofer.id,
          purchaseOrderId: null,
          invoiceNumber: 'ADE-001',
          invoiceTotal: '1000000.00',
          lines: [
            {
              kind: 'account',
              accountId: await w.accountId('6100'),
              description: 'Roof repairs, Block A',
              amount: '1000000.00',
              vat: 'none',
              noVatReason: 'Not VAT registered',
              whtCategory: 'building_construction',
            },
          ],
        }),
      )
      const paid = await payAs(tx, w, await payInput(w, id, '1000000.00'))
      const { requestId } = await askReversal({ ...w, billId: id }, paid.paymentId)
      const summary = await tx.execute<{ after: string }>(sql`
        select c->>'after' as after from approval_requests,
          jsonb_array_elements(summary->'changes') c
        where id = ${requestId} and c->>'field' = 'WHT payable'`)
      expect(summary.rows).toEqual([
        { after: '₦40,000.00 comes off what is owed to the Ogun State IRS' },
      ])
      await approveAs(await w.ctx(w.org.owner), requestId)
      await settle(tx)
      const original = await paymentEntry(tx, w.org.id, paid.paymentId)
      const mirror = await paymentEntryOf(tx, w.org.id, paid.paymentId, 'reversed')
      expect(mirror.map((l) => [l.code, l.debit, l.credit])).toEqual(
        original.map((l) => [l.code, l.credit, l.debit]),
      )
      expect(mirror.find((l) => l.code === '2315')).toMatchObject({ debit: '40000.00' })
    }),
  )
})

describe('three payments, the middle one reversed', () => {
  const A = '7000000.01'
  const C = '7069999.98'

  async function three(tx: DbOrTx) {
    const w = await paidWorld(tx, { settle: A })
    const middle = await payAs(tx, w, await payInput(w, w.billId, A))
    await payAs(tx, w, await payInput(w, w.billId, C))
    await reverseAs(w, middle.paymentId)
    await settle(tx)
    return { ...w, middleId: middle.paymentId }
  }

  it('owes exactly the middle one, on the bill, You owe, Bills to pay and the list', T, () =>
    withRollback(async (tx) => {
      const w = await three(tx)
      const ctx = await w.ctx(w.org.owner)
      const bill = await w.client().finance.bills.get({ id: w.billId })
      expect(bill).toMatchObject({ status: 'part_paid', paid: '14069999.99', outstanding: A })
      expect(bill.payments.map((p) => p.reversal?.state ?? 'live')).toEqual([
        'live',
        'reversed',
        'live',
      ])
      expect((await financeOverview(ctx, {}, '2027-01-05')).youOwe).toMatchObject({
        amountNgn: A,
        count: 1,
      })
      expect((await financeHome(ctx, {}, '2027-01-05')).billsDue).toMatchObject([
        { billId: w.billId, outstanding: A },
      ])
      const list = await w.client().finance.bills.list({ page: 1, pageSize: 20 })
      expect(list.items[0]).toMatchObject({ status: 'part_paid', outstanding: A })
    }),
  )

  it('paying it again clears the bill with WHT and bases exact to the kobo', T, () =>
    withRollback(async (tx) => {
      const w = await three(tx)
      const again = await payAs(tx, w, await payInput(w, w.billId, A))
      expect(again.notice).toMatch(/^BILL-0001 paid · /)
      expect(again.bill).toMatchObject({ status: 'paid', paid: TOTAL, outstanding: '0.00' })
      const live = await tx.execute<{ base: string; wht: string }>(sql`
        select sum(l.base)::text as base, sum(l.amount)::text as wht from bill_payment_wht l
        where l.organization_id = ${w.org.id} and l.payment_id <> ${w.middleId}
          and l.payment_id in (select id from bill_payments where bill_id = ${w.billId})`)
      expect(live.rows[0]).toEqual({ base: '19600000.00', wht: '392000.00' })
    }),
  )

  it('shows asked and reversed in the history, each with the amount', T, () =>
    withRollback(async (tx) => {
      const w = await three(tx)
      const { history } = await w.client().finance.bills.get({ id: w.billId })
      expect(
        history.filter((e) => e.kind.startsWith('payment_')).map((e) => [e.kind, e.amount]),
      ).toEqual([
        ['payment_recorded', A],
        ['payment_recorded', A],
        ['payment_recorded', C],
        ['payment_reversal_asked', A],
        ['payment_reversed', A],
      ])
    }),
  )

  it('trade payables agree with the middle one owed again', T, () =>
    withRollback(async (tx) => {
      const w = await three(tx)
      const rows = await tx.execute<{ net: string }>(sql`
        select (sum(l.credit) - sum(l.debit))::text as net from journal_lines l
        join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
        where l.organization_id = ${w.org.id} and a.code = '2100' and l.contact_id = ${w.bua.id}`)
      expect(rows.rows[0]?.net).toBe(A)
    }),
  )
})

describe('who records, asks and approves', () => {
  it('an owner who recorded it may ask, but neither asks and approves', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx, { by: 'owner' })
      const aisha = await createMember(tx, w.org, { role: 'finance' })
      const { requestId } = await askReversal(w, w.paymentId, w.org.owner)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      expect((await requestOf(tx, requestId))?.status).toBe('pending')
      await approveAs(await w.ctx(aisha.user), requestId)
      await settle(tx)
      expect((await w.billRow(w.billId)).status).toBe('approved')
    }),
  )

  it('a member limited to projects can neither ask, approve nor see it waiting', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const limited = await createMember(tx, w.org, {
        role: 'finance',
        projectIds: [w.project.id],
      })
      const { version } = await w.billRow(w.billId)
      const ask = () =>
        w.client(limited.user).finance.bills.reversePayment({
          paymentId: w.paymentId,
          billVersion: version,
          reason: WHY,
        })
      await expect(ask()).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const { requestId } = await askReversal(w, w.paymentId)
      await expect(approveAs(await w.ctx(limited.user), requestId)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(w.client(limited.user).approvals.get({ id: requestId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect((await w.billRow(w.billId)).status).toBe('paid')
    }),
  )
})

describe('a reversal request called off', () => {
  it('reads cancelled in the history and can be asked again', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const { requestId } = await askReversal(w, w.paymentId)
      await w.client().approvals.cancel({ id: requestId })
      const bill = await w.client().finance.bills.get({ id: w.billId })
      expect(bill.history.at(-1)).toMatchObject({
        kind: 'payment_reversal_ended',
        ended: 'cancelled',
        amount: TOTAL,
      })
      expect(bill.payments[0]?.reversal).toBeNull()
      await expect(askReversal(w, w.paymentId)).resolves.toBeDefined()
    }),
  )
})

describe('accounts changed since the payment', () => {
  it('refuses to ask when the bank’s ledger account is switched off', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      await switchOff(tx, w, sql`collection_account_id = ${w.wema}`)
      const { version } = await w.billRow(w.billId)
      await expect(
        w.client().finance.bills.reversePayment({
          paymentId: w.paymentId,
          billVersion: version,
          reason: WHY,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_off' } })
    }),
  )

  it('still reverses when only the bank account has since been archived', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      await tx.execute(sql`update collection_accounts set archived_at = now(),
        archived_by_user_id = ${w.org.owner.id}, version = version + 1 where id = ${w.wema}`)
      await reverseAs(w)
      await settle(tx)
      expect((await w.billRow(w.billId)).status).toBe('approved')
      const mirror = await paymentEntryOf(tx, w.org.id, w.paymentId, 'reversed')
      expect(mirror[0]?.entry_date).toBe(lagosTodayIso())
    }),
  )
})

describe('the payment’s request key sent again after its reversal', () => {
  it('answers for a payment in full without paying a second time', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx, { settle: '1000.00' })
      await reverseAs(w)
      await settle(tx)
      const input = await payInput(w, w.billId, TOTAL)
      const first = await payAs(tx, w, input)
      await reverseAs(w, first.paymentId)
      await settle(tx)
      const again = await payAs(tx, w, input)
      expect(again.paymentId).toBe(first.paymentId)
      expect(again.bill).toMatchObject({ status: 'approved', outstanding: TOTAL })
      expect(again.notice).toBe(replayedReversedNotice('BILL-0001', lagosTodayIso()))
    }),
  )

  it('answers for a part payment without failing or paying a second time', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx, { settle: '1000.00' })
      await reverseAs(w)
      await settle(tx)
      const input = await payInput(w, w.billId, SETTLE_15)
      const first = await payAs(tx, w, input)
      await reverseAs(w, first.paymentId)
      await settle(tx)
      const again = await payAs(tx, w, input)
      expect(again.paymentId).toBe(first.paymentId)
      expect(again.bill).toMatchObject({ status: 'approved', outstanding: TOTAL })
      expect(again.notice).toBe(replayedReversedNotice('BILL-0001', lagosTodayIso()))
    }),
  )
})
