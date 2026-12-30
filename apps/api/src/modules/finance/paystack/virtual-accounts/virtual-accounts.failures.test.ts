import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { paystackFailure, paystackOk, scriptedGateway } from '@/integrations/paystack/scripted'
import { withRollback } from '@/test/db'
import { auditsOf } from '../paystack.test-world'
import {
  customerOk,
  dvaOf,
  type VaWorld,
  vaOf,
  vasOf,
  vaWorld,
} from './virtual-accounts.test-world'

// Paystack failing part way, in the orders the plan names (§2 rules 11, 12; decision 0088), and
// a buyer who changes between two tries. The clock is the test's.

const T0 = new Date('2027-01-04T09:00:00.000Z')
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)

async function queued(tx: DbOrTx, n: number) {
  const w = await vaWorld(tx)
  const connectionId = await w.connect()
  const buyers = [w.adaeze, w.chidi]
  for (let i = buyers.length; i < n; i++) buyers.push(await w.buyer(`Buyer Number${i}`))
  await w.openSales(buyers.slice(0, n).map((b) => b.id))
  for (const [i, b] of buyers.slice(0, n).entries()) {
    await tx.execute(sql`insert into virtual_accounts (organization_id, entity_id, contact_id,
      connection_id, next_attempt_at)
      values (${w.org.id}, ${w.victoria.id}, ${b.id}, ${connectionId},
        ${new Date(T0.getTime() - (n - i) * 1000).toISOString()})`)
  }
  return { w, connectionId, buyers: buyers.slice(0, n) }
}

const runAt = (w: VaWorld, transport: PaystackTransport, minutes = 0) =>
  w.run({ transport, now: () => at(minutes) })

const flagOf = async (tx: DbOrTx, organizationId: string) => {
  const r = await tx.execute<{ flag: string | null }>(sql`select flag::text as flag
    from paystack_connections where organization_id = ${organizationId} and status = 'live'`)
  return r.rows[0]?.flag ?? null
}

/** A DVA call that timed out, with the customer already stored. */
async function timedOut(tx: DbOrTx) {
  const { w } = await queued(tx, 1)
  const p = scriptedGateway({
    createCustomer: [customerOk('01')],
    createDedicatedAccount: [paystackFailure('unavailable', 0)],
  })
  await runAt(w, p)
  return { w, p }
}

describe('adopting what Paystack already made', { timeout: 120_000 }, () => {
  it('asks for the customer’s accounts by Paystack’s customer id (plan §2 rule 11)', () =>
    withRollback(async (tx) => {
      const { w, p } = await timedOut(tx)
      p.push('listDedicatedAccounts', paystackOk([dvaOf('01')]))
      await runAt(w, p, 2)
      expect(p.calls.at(-1)).toMatchObject({
        method: 'listDedicatedAccounts',
        args: [{ customer: '1001' }],
      })
    }))

  it('never adopts an account that belongs to another customer', () =>
    withRollback(async (tx) => {
      const { w, p } = await timedOut(tx)
      p.push('listDedicatedAccounts', paystackOk([dvaOf('99'), dvaOf('01')]))
      await runAt(w, p, 2)
      expect((await vaOf(tx, w.org.id, w.adaeze.id))?.account_number).toBe('9930000701')
    }))

  it('creates the account when the only one Paystack lists is switched off', () =>
    withRollback(async (tx) => {
      const { w, p } = await timedOut(tx)
      p.push('listDedicatedAccounts', paystackOk([dvaOf('01', { active: false })]))
      p.push('createDedicatedAccount', paystackOk(dvaOf('02', { customerCode: 'CUS_01' })))
      await runAt(w, p, 2)
      expect((await vaOf(tx, w.org.id, w.adaeze.id))?.account_number).toBe('9930000702')
    }))

  it('creates nothing while the list itself fails, and adopts on the try after', () =>
    withRollback(async (tx) => {
      const { w, p } = await timedOut(tx)
      p.push(
        'listDedicatedAccounts',
        paystackFailure('unavailable', 503),
        paystackOk([dvaOf('01')]),
      )
      expect(await runAt(w, p, 2)).toMatchObject({ outcome: 'paused', deferred: 1 })
      expect(await vaOf(tx, w.org.id, w.adaeze.id)).toMatchObject({ attempts: 2 })
      expect(await runAt(w, p, 10)).toMatchObject({ assigned: 1 })
      expect(p.calls.filter((c) => c.method === 'createDedicatedAccount')).toHaveLength(1)
    }))

  it('keeps the customer through a 401 on the account call, and never makes a second one', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      const p = scriptedGateway({
        createCustomer: [customerOk('01')],
        createDedicatedAccount: [paystackFailure('rejected', 401)],
      })
      expect(await runAt(w, p)).toMatchObject({ outcome: 'key_rejected' })
      expect(await vaOf(tx, w.org.id, w.adaeze.id)).toMatchObject({
        status: 'pending',
        attempts: 0,
        paystack_customer_code: 'CUS_01',
        lease_token: null,
      })
      await tx.execute(sql`update paystack_connections set flag = null, flag_message = null,
        flagged_at = null where organization_id = ${w.org.id} and status = 'live'`)
      p.push('listDedicatedAccounts', paystackOk([]))
      p.push('createDedicatedAccount', paystackOk(dvaOf('01')))
      expect(await runAt(w, p, 5)).toMatchObject({ assigned: 1 })
      expect(p.calls.filter((c) => c.method === 'createCustomer')).toHaveLength(1)
    }))

  it('gets through a 429 then a 5xx then an answer, with one account and one audit', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      const p = scriptedGateway({
        createCustomer: [paystackFailure('limited', 429), customerOk('01')],
        createDedicatedAccount: [paystackFailure('unavailable', 502), paystackOk(dvaOf('01'))],
        listDedicatedAccounts: [paystackOk([]), paystackOk([])],
      })
      await runAt(w, p)
      await runAt(w, p, 1)
      expect(await vaOf(tx, w.org.id, w.adaeze.id)).toMatchObject({ attempts: 1, throttles: 0 })
      expect(await runAt(w, p, 3)).toMatchObject({ assigned: 1 })
      expect(await vasOf(tx, w.org.id)).toHaveLength(1)
      expect(await auditsOf(tx, w.org.id, 'finance.virtual_account.assigned')).toHaveLength(1)
      expect(p.left()).toEqual({})
    }))
})

const refused = (message = 'Invalid phone number') => paystackFailure('refused', 400, message)

describe('refusals in a row', { timeout: 120_000 }, () => {
  it('don’t stop the run when a buyer succeeds between them', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 9)
      const four = () => [refused(), refused(), refused(), refused()]
      const p = scriptedGateway({
        createCustomer: [...four(), customerOk('01'), ...four()],
        createDedicatedAccount: [paystackOk(dvaOf('01'))],
      })
      expect(await runAt(w, p)).toMatchObject({ outcome: 'done', assigned: 1, failed: 8 })
      expect(await flagOf(tx, w.org.id)).toBeNull()
    }))

  it('don’t stop the run when Paystack’s words differ', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 6)
      const p = scriptedGateway({
        createCustomer: ['a', 'b', 'a', 'b', 'a', 'b'].map((m) => refused(m)),
      })
      expect(await runAt(w, p)).toMatchObject({ outcome: 'done', failed: 6 })
      expect(await flagOf(tx, w.org.id)).toBeNull()
    }))

  it('leave the buyers not reached free at once, not leased', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 7)
      const p = scriptedGateway({ createCustomer: [1, 2, 3, 4, 5].map(() => refused()) })
      await runAt(w, p)
      const waiting = (await vasOf(tx, w.org.id)).filter((r) => r.status === 'pending')
      expect(waiting.map((r) => r.lease_token)).toEqual([null, null])
    }))
})

describe('a buyer who changes between queueing and Paystack', { timeout: 120_000 }, () => {
  it('fails without a call when their email was removed', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      await tx.execute(sql`update contacts set email = null where id = ${w.adaeze.id}`)
      const p = scriptedGateway()
      expect(await runAt(w, p)).toMatchObject({ failed: 1 })
      expect(p.calls).toHaveLength(0)
      expect((await vaOf(tx, w.org.id, w.adaeze.id))?.failure).toBe('missing_email')
    }))

  it('keeps the Paystack customer already made when their email and phone change', () =>
    withRollback(async (tx) => {
      const { w, p } = await timedOut(tx)
      await tx.execute(sql`update contacts set email = 'new@example.com',
        phone = '+2348039999999' where id = ${w.adaeze.id}`)
      p.push('listDedicatedAccounts', paystackOk([dvaOf('01')]))
      expect(await runAt(w, p, 2)).toMatchObject({ assigned: 1 })
      expect(p.calls.filter((c) => c.method === 'createCustomer')).toHaveLength(1)
      expect(await vasOf(tx, w.org.id)).toHaveLength(1)
    }))
})
