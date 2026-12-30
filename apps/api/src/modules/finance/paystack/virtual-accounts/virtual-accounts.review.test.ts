import { VIRTUAL_ACCOUNT_NUMBER_TAKEN_MESSAGE } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import type { PaystackGateway, PaystackTransport } from '@/integrations/paystack/gateway'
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

// The review's fixes to the runner (Finance slice 11 PR 3): a clashing account number fails one
// buyer, not the company; flags are audited; a buyer whose naira sale ended is never sent to
// Paystack; the account call needs the row still held; and Vento Real Estate's own refusals
// (no phone, a shared customer) leave the streak of Paystack's refusals as it was.

const T0 = new Date('2027-01-04T09:00:00.000Z')

/** Pending rows for `contactIds`, oldest first, each with an open naira sale. */
async function queue(tx: DbOrTx, w: VaWorld, connectionId: string, contactIds: string[]) {
  await w.openSales(contactIds)
  for (const [i, id] of contactIds.entries()) {
    await tx.execute(sql`insert into virtual_accounts (organization_id, entity_id, contact_id,
      connection_id, next_attempt_at) values (${w.org.id}, ${w.victoria.id}, ${id},
      ${connectionId}, ${new Date(T0.getTime() - (contactIds.length - i) * 1000).toISOString()})`)
  }
}

const runWith = (w: VaWorld, transport: PaystackTransport) => w.run({ transport, now: () => T0 })

const flagOf = async (tx: DbOrTx, organizationId: string) => {
  const r = await tx.execute<{ flag: string | null }>(sql`select flag::text as flag
    from paystack_connections where organization_id = ${organizationId} and status = 'live'`)
  return r.rows[0]?.flag ?? null
}

describe('an account number another buyer already has', { timeout: 120_000 }, () => {
  it('fails that buyer with fixed words, and the company carries on', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      const connectionId = await w.connect()
      const emeka = await w.buyer('Emeka Nwosu')
      await queue(tx, w, connectionId, [w.adaeze.id, w.chidi.id, emeka.id])
      const p = scriptedGateway({
        createCustomer: [customerOk('01'), customerOk('02'), customerOk('03')],
        createDedicatedAccount: [
          paystackOk(dvaOf('01')),
          paystackOk(dvaOf('01', { id: '7002', customerCode: 'CUS_02' })),
          paystackOk(dvaOf('03')),
        ],
      })
      expect(await runWith(w, p)).toMatchObject({ outcome: 'done', assigned: 2, failed: 1 })
      expect(await vaOf(tx, w.org.id, w.chidi.id)).toMatchObject({
        status: 'failed',
        failure: 'provider_refused',
        provider_message: VIRTUAL_ACCOUNT_NUMBER_TAKEN_MESSAGE,
        lease_token: null,
      })
      expect((await vaOf(tx, w.org.id, emeka.id))?.status).toBe('active')
    }))
})

describe('flagging the connection', { timeout: 120_000 }, () => {
  it('is audited as the system with the words shown, once', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      const connectionId = await w.connect()
      await queue(tx, w, connectionId, [w.adaeze.id])
      const p = scriptedGateway({ createCustomer: [paystackFailure('rejected', 401)] })
      expect(await runWith(w, p)).toMatchObject({ outcome: 'key_rejected' })
      const [flagged, ...more] = await auditsOf(tx, w.org.id, 'finance.paystack.flagged')
      expect(more).toEqual([])
      expect(flagged).toMatchObject({
        actorUserId: null,
        actorName: 'System',
        targetType: 'entity',
        targetId: w.victoria.id,
        metadata: { connectionId, flag: 'key_rejected' },
      })
      expect(String((flagged?.metadata as { message?: string } | null)?.message)).toMatch(
        /^Paystack refused the key on /,
      )
    }))

  it('records who cleared a refusing flag with Try all again', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      const connectionId = await w.connect()
      await tx.execute(sql`update paystack_connections set flag = 'refusing',
        flag_message = 'Paystack refused 5 buyers'' accounts in a row: Invalid phone',
        flagged_at = now() where organization_id = ${w.org.id} and id = ${connectionId}`)
      await w.client(w.tunde.user).client.paystack.retryVirtualAccounts({ entityId: w.victoria.id })
      expect(await flagOf(tx, w.org.id)).toBeNull()
      const [cleared] = await auditsOf(tx, w.org.id, 'finance.paystack.flag_cleared')
      expect(cleared).toMatchObject({
        actorUserId: w.tunde.user.id,
        targetId: w.victoria.id,
        metadata: {
          connectionId,
          flag: 'refusing',
          message: "Paystack refused 5 buyers' accounts in a row: Invalid phone",
          retried: 0,
        },
      })
    }))
})

describe('a buyer whose naira sale has ended', { timeout: 120_000 }, () => {
  it('is retired before Paystack is asked, and comes back with a new sale', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      const connectionId = await w.connect()
      // Chidi's only sale here is in pounds.
      await w.sell('A-03', w.chidi.id, { fx: { rate: '2000.00' } })
      await tx.execute(sql`insert into virtual_accounts (organization_id, entity_id, contact_id,
        connection_id) values (${w.org.id}, ${w.victoria.id}, ${w.chidi.id}, ${connectionId})`)
      const p = scriptedGateway({})
      expect(await w.run({ transport: p })).toMatchObject({ retired: 1, assigned: 0 })
      expect(p.calls).toEqual([])
      expect((await vasOf(tx, w.org.id)).map((r) => [r.status, r.retired_reason])).toEqual([
        ['retired', 'no_open_sale'],
      ])
      await w.sell('C-02', w.chidi.id)
      expect(await w.seed()).toMatchObject({ inserted: 1 })
    }))

  it('isn’t queued again once their details are fixed', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      const chika = await w.buyer('Chika Obi', { phone: null })
      await w.sell('A-02', chika.id)
      await w.connect()
      await w.seed()
      await w.run()
      expect(await vaOf(tx, w.org.id, chika.id)).toMatchObject({ failure: 'missing_phone' })
      // The sale is withdrawn (test-only: the status straight, triggers off), then the phone fixed.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update subscriptions set status = 'cancelled'
        where organization_id = ${w.org.id} and contact_id = ${chika.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await tx.execute(sql`update contacts set phone = '+2348031112222' where id = ${chika.id}`)
      expect(await w.seed()).toEqual({ inserted: 0, requeued: 0 })
    }))
})

describe('the account call', { timeout: 120_000 }, () => {
  it('isn’t made once another run has taken the row', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      const connectionId = await w.connect()
      await queue(tx, w, connectionId, [w.adaeze.id])
      // A try after a timeout: the customer is made, Paystack's list is asked, then the account.
      await tx.execute(sql`update virtual_accounts set attempts = 1
        where organization_id = ${w.org.id} and contact_id = ${w.adaeze.id}`)
      const accountCalls: string[] = []
      // Another run takes the row over while the list call is out.
      const stolen: PaystackTransport = {
        kind: 'scripted',
        bind: (key, scope) => {
          const g: PaystackGateway = w.fake.bind(key, scope)
          return {
            ...g,
            listDedicatedAccounts: async (input) => {
              const answer = await g.listDedicatedAccounts(input)
              await tx.execute(sql`update virtual_accounts set lease_token = gen_random_uuid()
                where organization_id = ${w.org.id} and contact_id = ${w.adaeze.id}`)
              return answer
            },
            createDedicatedAccount: async (input) => {
              accountCalls.push(input.customer)
              return g.createDedicatedAccount(input)
            },
          }
        },
      }
      expect(await runWith(w, stolen)).toMatchObject({ assigned: 0, dropped: 1 })
      expect(accountCalls).toEqual([])
    }))
})

describe('the streak of refusals', { timeout: 120_000 }, () => {
  it('isn’t broken by a buyer Vento Real Estate fails itself', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      const connectionId = await w.connect()
      const others = []
      for (const name of ['Buyer Numberc', 'Buyer Numberd', 'Buyer Numbere']) {
        others.push(await w.buyer(name))
      }
      const chika = await w.buyer('Chika Obi', { phone: null })
      const [c, d, e] = others.map((b) => b.id)
      await queue(tx, w, connectionId, [
        w.adaeze.id,
        w.chidi.id,
        c ?? '',
        d ?? '',
        chika.id,
        e ?? '',
      ])
      const refused = paystackFailure('refused', 400, 'Invalid phone number')
      const p = scriptedGateway({ createCustomer: Array(5).fill(refused) })
      expect(await runWith(w, p)).toMatchObject({ outcome: 'refusing', failed: 6 })
      expect(await flagOf(tx, w.org.id)).toBe('refusing')
      expect((await vaOf(tx, w.org.id, chika.id))?.failure).toBe('missing_phone')
    }))
})
