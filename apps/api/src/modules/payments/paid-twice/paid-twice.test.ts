import { addDays } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  type ResolveWorld,
  resolveWorld,
} from '@/modules/finance/paystack/money/resolve.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { noticeOn } from '../transfer-notices/notices.test-world'

// Three ways to get paid B3b (plan §8.8, §11 B3 tests): a Paystack receipt and a bank transfer
// receipt on one sale for the same amount within 7 days, in either order, or a Paystack receipt
// landing while a buyer's "I've sent it" for that amount waits, raise one open Paid twice? in the
// transaction of the second. Both payments stay; nothing is refunded. Dates are relative to
// today, so the tests pass whatever day they run. No test reaches Paystack.

const T = { timeout: 120_000 }
const AMOUNT = '2479167.00'

type Check = {
  status: string
  first_receipt_id: string
  second_receipt_id: string | null
  transfer_notice_id: string | null
  amount: string
}

async function checks(tx: DbOrTx, organizationId: string): Promise<Check[]> {
  const r = await tx.execute<Check>(sql`select status::text as status, first_receipt_id,
      second_receipt_id, transfer_notice_id, amount::text as amount
    from paid_twice_checks where organization_id = ${organizationId} order by created_at, id`)
  return r.rows
}

/** Finance records a bank transfer of `amount` into Wema on `sale`. */
async function bank(w: ResolveWorld, sale: string, amount = AMOUNT, method?: 'cash') {
  const out = await w.record(w.tunde.user, sale, amount, { email: false, method })
  return out.receipt.id
}

/** Moves a receipt's day back `days` (replica: receipts are append-only). */
async function dateBack(tx: DbOrTx, id: string, days: number) {
  await replica(
    tx,
    sql`update receipts set received_on = ${addDays(TODAY, -days)}::date
    where id = ${id}`,
  )
}

async function replica(tx: DbOrTx, q: SQL) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(q)
  await tx.execute(sql`set local session_replication_role = origin`)
}

describe('raising Paid twice?', T, () => {
  it('a bank receipt after a Paystack one for the same amount: one open check', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const paystack = await w.receipted(AMOUNT)
      const second = await bank(w, w.adaezeSale)
      expect(await checks(tx, w.org.id)).toEqual([
        {
          status: 'open',
          first_receipt_id: paystack.receiptIds[0],
          second_receipt_id: second,
          transfer_notice_id: null,
          amount: AMOUNT,
        },
      ])
    }))

  it('a Paystack receipt after a bank one raises it too', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const first = await bank(w, w.adaezeSale)
      const paystack = await w.receipted(AMOUNT)
      expect(await checks(tx, w.org.id)).toMatchObject([
        { first_receipt_id: first, second_receipt_id: paystack.receiptIds[0] },
      ])
    }))

  it.each([
    [7, 1],
    [8, 0],
  ])('receipts %i days apart raise %i', (days, n) =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const first = await bank(w, w.adaezeSale)
      await dateBack(tx, first, days)
      await w.receipted(AMOUNT)
      expect(await checks(tx, w.org.id)).toHaveLength(n)
    }),
  )

  it('another amount, cash, two bank receipts, or another sale raise none', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      await bank(w, w.adaezeSale, '2479166.99')
      await bank(w, w.adaezeSale, AMOUNT, 'cash')
      await bank(w, w.chidiSale)
      await w.receipted(AMOUNT)
      await bank(w, w.chidiSale)
      expect(await checks(tx, w.org.id)).toEqual([])
    }))

  it("a Paystack receipt while the buyer's notice for that amount waits: a check on the notice", () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const notice = await noticeOn(tx, w.org.id, w.adaezeSale, AMOUNT)
      const paystack = await w.receipted(AMOUNT)
      expect(await checks(tx, w.org.id)).toEqual([
        {
          status: 'open',
          first_receipt_id: paystack.receiptIds[0],
          second_receipt_id: null,
          transfer_notice_id: notice,
          amount: AMOUNT,
        },
      ])
      // Finance then records the bank one: the same two payments, raised once.
      await bank(w, w.adaezeSale)
      expect(await checks(tx, w.org.id)).toHaveLength(1)
    }))

  it('the keys pin both sides to one sale in one organization', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const mine = await bank(w, w.adaezeSale)
      const chidis = await bank(w, w.chidiSale, '1000.00')
      const other = await createOrganization(tx)
      const insert = async (org: string, first: string, second: string) => {
        try {
          await tx.transaction((s) =>
            s.execute(sql`insert into paid_twice_checks (organization_id, entity_id,
                subscription_id, currency, amount, first_receipt_id, second_receipt_id)
              values (${org}, ${w.victoria.id}, ${w.adaezeSale}, 'NGN', 1, ${first}, ${second})`),
          )
          return null
        } catch (error) {
          return (error as { cause?: { constraint?: string } }).cause?.constraint
        }
      }
      expect(await insert(w.org.id, mine, chidis)).toBe('paid_twice_checks_second_fk')
      expect(await insert(other.id, mine, chidis)).toMatch(/^paid_twice_checks_\w+_fk$/)
    }))

  it('a reversed receipt never pairs', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const first = await bank(w, w.adaezeSale)
      await w.reverse(first, { reason: 'recorded_twice' })
      await w.receipted(AMOUNT)
      expect(await checks(tx, w.org.id)).toEqual([])
    }))
})

describe('payments.checkPaidTwice and the list', T, () => {
  async function raised(tx: DbOrTx) {
    const w = await resolveWorld(tx)
    await w.receipted(AMOUNT)
    await bank(w, w.adaezeSale)
    const api = (user = w.tunde.user) => w.client(user).client.payments
    const [row] = (await api().paidTwiceChecks({})).items
    if (!row) throw new Error('no check')
    return { w, api, row }
  }

  it('lists the open check with both receipts, and Finance home counts it', () =>
    withRollback(async (tx) => {
      const { w, row } = await raised(tx)
      expect(row).toMatchObject({
        status: 'open',
        amount: AMOUNT,
        currency: 'NGN',
        first: { throughPaystack: true },
        second: { throughPaystack: false, receivedOn: TODAY },
        notice: null,
        subscription: { id: w.adaezeSale },
      })
      const home = await w.client(w.tunde.user).client.finance.home({})
      expect(home.paidTwice).toEqual({ count: 1 })
    }))

  it('checks it once; a second check is already_checked; audited both times it changed', () =>
    withRollback(async (tx) => {
      const { w, api, row } = await raised(tx)
      const done = await api().checkPaidTwice({ id: row.id, outcome: 'two_payments' })
      expect(done).toMatchObject({
        status: 'checked',
        outcome: 'two_payments',
        checkedBy: 'Tunde Ola',
      })
      await expect(
        api(w.aisha.user).checkPaidTwice({ id: row.id, outcome: 'same_money' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'already_checked' } })
      const audit = await tx.execute<{ action: string }>(sql`select action from audit_events
        where organization_id = ${w.org.id} and target_id = ${row.id} order by created_at`)
      expect(audit.rows.map((a) => a.action)).toEqual([
        'finance.paid_twice.raised',
        'finance.paid_twice.checked',
      ])
      expect((await api().paidTwiceChecks({})).total).toBe(0)
      expect((await api().paidTwiceChecks({ status: 'checked' })).total).toBe(1)
    }))

  it("'other' needs a note; a viewer can't check; another organization's id is NOT_FOUND", () =>
    withRollback(async (tx) => {
      const { w, api, row } = await raised(tx)
      await expect(api().checkPaidTwice({ id: row.id, outcome: 'other' })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      await expect(
        api(viewer.user).checkPaidTwice({ id: row.id, outcome: 'two_payments' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      const other = await createOrganization(tx)
      const stranger = await createMember(tx, other, { role: 'finance' })
      const theirs = clientAs(tx, stranger.user, { activeOrganizationId: other.id }).client
      expect((await theirs.payments.paidTwiceChecks({})).total).toBe(0)
      await expect(
        theirs.payments.checkPaidTwice({ id: row.id, outcome: 'two_payments' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('a member limited to another company, or to projects, sees none', () =>
    withRollback(async (tx) => {
      const { w, api, row } = await raised(tx)
      const park = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const site = await createMember(tx, w.org, { role: 'finance', projectIds: [w.vg.id] })
      for (const m of [park, site]) {
        expect((await api(m.user).paidTwiceChecks({})).total).toBe(0)
        await expect(
          api(m.user).checkPaidTwice({ id: row.id, outcome: 'two_payments' }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }))

  it('the database keeps it: no delete, no second check, nothing else changes', () =>
    withRollback(async (tx) => {
      const { w, api, row } = await raised(tx)
      const refused = async (q: SQL) => {
        try {
          await tx.transaction((s) => s.execute(q))
          return null
        } catch (error) {
          return (error as { cause?: { constraint?: string } }).cause?.constraint
        }
      }
      const mine = sql`organization_id = ${w.org.id} and id = ${row.id}`
      expect(await refused(sql`delete from paid_twice_checks where ${mine}`)).toBe(
        'paid_twice_checks_flow',
      )
      expect(await refused(sql`update paid_twice_checks set amount = 1 where ${mine}`)).toBe(
        'paid_twice_checks_flow',
      )
      await api().checkPaidTwice({ id: row.id, outcome: 'same_money' })
      expect(await refused(sql`update paid_twice_checks set note = 'later' where ${mine}`)).toBe(
        'paid_twice_checks_flow',
      )
      expect(await refused(sql`truncate paid_twice_checks`)).toBe('paid_twice_checks_flow')
    }))
})
