import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import type { PaystackGateway, PaystackTransport } from '@/integrations/paystack/gateway'
import { paystackFailure, paystackOk, scriptedGateway } from '@/integrations/paystack/scripted'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'
import { auditsOf, connections, testKey } from '../paystack.test-world'
import {
  customerOk,
  dvaOf,
  type VaWorld,
  vaOf,
  vasOf,
  vaWorld,
} from './virtual-accounts.test-world'

// The runner (plan §2 rules 10–12, §5 "runner.ts"; decision 0088) against a scripted Paystack
// that names every call: customer, then account, then active; timeouts adopt what Paystack made;
// 429 and 5xx back off; a 401, five identical refusals or the account limit stop the run and flag
// the connection; leases keep two runs off one row. The clock is the test's.

const T0 = new Date('2027-01-04T09:00:00.000Z')
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)

/** Victoria live on the fake, with a pending row for each buyer (inserted straight), each with an open sale. */
async function queued(tx: DbOrTx, n: number) {
  const w = await vaWorld(tx)
  const connectionId = await w.connect()
  const buyers = [w.adaeze, w.chidi]
  for (let i = buyers.length; i < n; i++) buyers.push(await w.buyer(`Buyer Number${i}`))
  await w.openSales(buyers.slice(0, n).map((b) => b.id))
  for (const b of buyers.slice(0, n)) {
    await tx.execute(sql`insert into virtual_accounts (organization_id, entity_id, contact_id,
      connection_id, next_attempt_at)
      values (${w.org.id}, ${w.victoria.id}, ${b.id}, ${connectionId}, ${T0.toISOString()})`)
  }
  return { w, connectionId, buyers: buyers.slice(0, n) }
}

const runAt = (w: VaWorld, transport: PaystackTransport, minutes = 0) =>
  w.run({ transport, now: () => at(minutes) })

describe('the virtual accounts runner', { timeout: 120_000 }, () => {
  it('creates the customer, then the account, and marks it active with its audit', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      const p = scriptedGateway({
        createCustomer: [customerOk('01')],
        createDedicatedAccount: [paystackOk(dvaOf('01'))],
      })
      expect(await runAt(w, p)).toMatchObject({ outcome: 'done', assigned: 1 })
      expect(p.calls.map((c) => c.method)).toEqual(['createCustomer', 'createDedicatedAccount'])
      expect(p.calls[0]?.args[0]).toMatchObject({
        email: 'adaeze.okonkwo@example.com',
        firstName: 'Adaeze',
        lastName: 'Okonkwo',
        phone: '+2348031234567',
        metadata: { vento_contact: w.adaeze.id },
      })
      expect(p.calls[1]?.args[0]).toEqual({ customer: 'CUS_01', preferredBank: 'test-bank' })
      expect(await vaOf(tx, w.org.id, w.adaeze.id)).toMatchObject({
        status: 'active',
        account_number: '9930000701',
        bank_name: 'Wema Bank',
        paystack_customer_code: 'CUS_01',
        lease_token: null,
      })
      const [audit] = await auditsOf(tx, w.org.id, 'finance.virtual_account.assigned')
      expect(audit).toMatchObject({ targetId: w.adaeze.id, targetLabel: 'Adaeze Okonkwo' })
      expect(JSON.stringify(audit)).not.toContain('9930000701')
    }))

  it('after a timeout on the customer call, the next try adopts the account Paystack made', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      const p = scriptedGateway({ createCustomer: [paystackFailure('unavailable', 0)] })
      expect(await runAt(w, p)).toMatchObject({ outcome: 'paused', deferred: 1 })
      const waiting = await vaOf(tx, w.org.id, w.adaeze.id)
      expect(waiting).toMatchObject({ status: 'pending', attempts: 1, lease_token: null })
      expect(new Date(waiting?.next_attempt_at ?? '').toISOString()).toBe(at(1).toISOString())
      // Not yet due a minute early.
      expect(await runAt(w, p, 0.5)).toMatchObject({ assigned: 0 })
      p.push('createCustomer', customerOk('01'))
      p.push('listDedicatedAccounts', paystackOk([dvaOf('01')]))
      expect(await runAt(w, p, 2)).toMatchObject({ assigned: 1 })
      expect(p.calls.map((c) => c.method)).toEqual([
        'createCustomer',
        'createCustomer',
        'listDedicatedAccounts',
      ])
      expect(await vasOf(tx, w.org.id)).toHaveLength(1)
    }))

  it('after a timeout on the account call, keeps the customer and adopts the account next try', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      const p = scriptedGateway({
        createCustomer: [customerOk('01')],
        createDedicatedAccount: [paystackFailure('unavailable', 504)],
      })
      await runAt(w, p)
      expect(await vaOf(tx, w.org.id, w.adaeze.id)).toMatchObject({
        status: 'pending',
        paystack_customer_code: 'CUS_01',
        attempts: 1,
      })
      p.push('listDedicatedAccounts', paystackOk([dvaOf('01')]))
      expect(await runAt(w, p, 2)).toMatchObject({ assigned: 1 })
      expect(p.calls.at(-1)).toMatchObject({
        method: 'listDedicatedAccounts',
        args: [{ customer: '1001' }],
      })
    }))

  it('creates the account after a timeout when Paystack has none for the customer', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      const p = scriptedGateway({
        createCustomer: [customerOk('01')],
        createDedicatedAccount: [paystackFailure('unavailable', 0), paystackOk(dvaOf('01'))],
        listDedicatedAccounts: [paystackOk([])],
      })
      await runAt(w, p)
      expect(await runAt(w, p, 2)).toMatchObject({ assigned: 1 })
    }))

  it('waits as long as Retry-After says on a 429, without using up a try', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 2)
      const p = scriptedGateway({
        createCustomer: [paystackFailure('limited', 429, 'Slow down', 45)],
      })
      expect(await runAt(w, p)).toMatchObject({ outcome: 'paused', deferred: 1 })
      // The run stopped: the second buyer wasn't called.
      expect(p.calls).toHaveLength(1)
      const row = (await vasOf(tx, w.org.id)).find((r) => r.throttles === 1)
      expect(row).toMatchObject({ attempts: 0, throttles: 1, lease_token: null })
      expect(new Date(row?.next_attempt_at ?? '').toISOString()).toBe(
        new Date(T0.getTime() + 45_000).toISOString(),
      )
    }))

  it('doubles the wait from 30 s on a 429 without Retry-After', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      const p = scriptedGateway({
        createCustomer: [paystackFailure('limited', 429), paystackFailure('limited', 429)],
      })
      await runAt(w, p)
      await runAt(w, p, 1)
      const row = await vaOf(tx, w.org.id, w.adaeze.id)
      expect(row?.throttles).toBe(2)
      expect(new Date(row?.next_attempt_at ?? '').toISOString()).toBe(
        new Date(at(1).getTime() + 60_000).toISOString(),
      )
    }))

  it('backs off on 5xx and fails as provider_error after 8 tries', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      const p = scriptedGateway()
      let minute = 0
      for (let i = 1; i <= 8; i++) {
        p.push('createCustomer', paystackFailure('unavailable', 503))
        await runAt(w, p, minute)
        minute += 61
      }
      expect(await vaOf(tx, w.org.id, w.adaeze.id)).toMatchObject({
        status: 'failed',
        failure: 'provider_error',
        attempts: 7,
      })
      expect(p.calls).toHaveLength(8)
    }))

  it('flags the connection on a 401 and stops, leaving the buyer to try later', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 2)
      const p = scriptedGateway({ createCustomer: [paystackFailure('rejected', 401)] })
      expect(await runAt(w, p)).toMatchObject({ outcome: 'key_rejected' })
      expect(p.calls).toHaveLength(1)
      const [live] = (await connections(tx, w.org.id)).filter((c) => c.status === 'live')
      const flagged = await tx.execute<{ flag: string; flag_message: string }>(
        sql`select flag::text as flag, flag_message from paystack_connections where id = ${live?.id}`,
      )
      expect(flagged.rows[0]).toEqual({
        flag: 'key_rejected',
        flag_message: 'Paystack refused the key on 4 Jan 2027. Change keys.',
      })
      expect((await vasOf(tx, w.org.id)).map((r) => r.status)).toEqual(['pending', 'pending'])
      // A flagged connection runs nothing until it is fixed.
      expect(await runAt(w, p, 5)).toMatchObject({ outcome: 'no_connection' })
    }))

  it('stops after five identical refusals and flags the connection with Paystack’s words', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 6)
      const refused = () => paystackFailure('refused', 400, 'Invalid phone number')
      const p = scriptedGateway({
        createCustomer: [refused(), refused(), refused(), refused(), refused()],
      })
      expect(await runAt(w, p)).toMatchObject({ outcome: 'refusing', failed: 5 })
      expect(p.calls).toHaveLength(5)
      const rows = await vasOf(tx, w.org.id)
      expect(rows.filter((r) => r.failure === 'provider_refused')).toHaveLength(5)
      expect(rows.filter((r) => r.status === 'pending')).toHaveLength(1)
      const flagged = await tx.execute<{ flag: string; flag_message: string }>(
        sql`select flag::text as flag, flag_message from paystack_connections
          where organization_id = ${w.org.id} and status = 'live'`,
      )
      expect(flagged.rows[0]).toEqual({
        flag: 'refusing',
        flag_message: "Paystack refused 5 buyers' accounts in a row: Invalid phone number",
      })
    }))

  it('fails the second buyer who comes back as the same Paystack customer', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 2)
      const p = scriptedGateway({
        createCustomer: [customerOk('01'), customerOk('01')],
        createDedicatedAccount: [paystackOk(dvaOf('01'))],
      })
      expect(await runAt(w, p)).toMatchObject({ assigned: 1, failed: 1 })
      const rows = await vasOf(tx, w.org.id)
      expect(rows.map((r) => r.failure).sort()).toEqual([null, 'shared_customer'])
    }))

  it('names Paystack’s account limit and stops there', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      const p = scriptedGateway({
        createCustomer: [customerOk('01')],
        createDedicatedAccount: [
          paystackFailure('refused', 400, 'You have reached the limit of dedicated accounts'),
        ],
        listDedicatedAccounts: [paystackOk([])],
      })
      expect(await runAt(w, p)).toMatchObject({ outcome: 'refusing' })
      expect(await vaOf(tx, w.org.id, w.adaeze.id)).toMatchObject({
        status: 'failed',
        failure: 'account_limit',
      })
    }))

  it('reaches the fake’s account limit after three buyers', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      const others = [await w.buyer('Ngozi Eze'), await w.buyer('Emeka Nwosu')]
      await w.sell('A-02', w.adaeze.id)
      await w.sell('A-03', w.chidi.id)
      await w.sell('C-01', others[0]?.id ?? '')
      await w.sell('C-02', others[1]?.id ?? '')
      await w.connect({ key: testKey('limit3') })
      await w.seed()
      expect(await w.run()).toMatchObject({ outcome: 'refusing', assigned: 3, failed: 1 })
      expect((await vasOf(tx, w.org.id)).map((r) => r.failure).filter(Boolean)).toEqual([
        'account_limit',
      ])
    }))

  it('never takes a row another run holds, and takes it back once the lease ran out', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      await tx.execute(sql`update virtual_accounts set lease_token = gen_random_uuid(),
        lease_until = ${at(2).toISOString()} where organization_id = ${w.org.id}`)
      const p = scriptedGateway()
      expect(await runAt(w, p, 1)).toMatchObject({ outcome: 'done', assigned: 0 })
      expect(p.calls).toHaveLength(0)
      p.push('createCustomer', customerOk('01'))
      p.push('listDedicatedAccounts', paystackOk([]))
      p.push('createDedicatedAccount', paystackOk(dvaOf('01')))
      expect(await runAt(w, p, 3)).toMatchObject({ assigned: 1 })
    }))

  it('drops a result once another run has taken the row over', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      // Paystack answers after the lease ran out and another run took the row.
      const takeover: PaystackTransport = {
        kind: 'scripted',
        bind: () =>
          ({
            createCustomer: async () => {
              await tx.execute(sql`update virtual_accounts set lease_token = gen_random_uuid()
                where organization_id = ${w.org.id}`)
              return customerOk('01')
            },
          }) as unknown as PaystackGateway,
      }
      expect(await runAt(w, takeover)).toMatchObject({ dropped: 1, assigned: 0 })
      expect(await vaOf(tx, w.org.id, w.adaeze.id)).toMatchObject({
        status: 'pending',
        paystack_customer_code: null,
      })
    }))

  it('assigns nothing while the organization doesn’t have Paystack', () =>
    withRollback(async (tx) => {
      const { w } = await queued(tx, 1)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      const p = scriptedGateway()
      expect(await runAt(w, p)).toMatchObject({ outcome: 'feature_off' })
      expect(p.calls).toHaveLength(0)
    }))

  it('assigns nothing new once disconnected', () =>
    withRollback(async (tx) => {
      const { w, connectionId } = await queued(tx, 1)
      await tx.execute(sql`update paystack_connections set status = 'disconnected',
        ended_at = now() where id = ${connectionId}`)
      const p = scriptedGateway()
      expect(await runAt(w, p)).toMatchObject({ outcome: 'no_connection' })
      expect(p.calls).toHaveLength(0)
    }))

  it('fails a buyer with one name without calling Paystack', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      const cher = await w.buyer('Cher')
      await w.sell('A-02', cher.id)
      await w.connect()
      await w.seed()
      const p = scriptedGateway()
      expect(await w.run({ transport: p })).toMatchObject({ failed: 1 })
      expect(p.calls).toHaveLength(0)
      expect(await vaOf(tx, w.org.id, cher.id)).toMatchObject({ failure: 'name_incomplete' })
    }))
})
