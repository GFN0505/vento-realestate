import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { createFakeTransport } from '@/integrations/paystack/fake'
import type { PaystackGateway, PaystackTransport } from '@/integrations/paystack/gateway'
import { paystackFailure } from '@/integrations/paystack/scripted'
import { gate } from '@/modules/ledger/catch-up/catch-up.committed.test-world'
import { auditsOf } from '../paystack.test-world'
import { runVirtualAccounts } from './runner'
import { noSleep, vasOf, vaWorld } from './virtual-accounts.test-world'

// Two runners at once, on real connections of the pool (plan §5 "runner.ts"; decision 0088):
// never two Paystack accounts for one buyer. The rows are committed. One Paystack (the fake)
// serves both; a gate holds one runner mid-call.

const T0 = new Date('2027-01-04T09:00:00.000Z')
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)
const T = { timeout: 120_000 }

async function committed(n: number) {
  return db.transaction(async (tx) => {
    const w = await vaWorld(tx)
    const connectionId = await w.connect()
    const buyers = [w.adaeze, w.chidi]
    for (let i = buyers.length; i < n; i++)
      buyers.push(await w.buyer(`Race Buyer ${String.fromCharCode(65 + i)}`))
    await w.openSales(buyers.slice(0, n).map((b) => b.id))
    for (const b of buyers.slice(0, n)) {
      await tx.execute(sql`insert into virtual_accounts (organization_id, entity_id, contact_id,
        connection_id, next_attempt_at)
        values (${w.org.id}, ${w.victoria.id}, ${b.id}, ${connectionId}, ${T0.toISOString()})`)
    }
    return { org: w.org.id, entity: w.victoria.id }
  })
}

type Hooks = Partial<{
  [M in keyof PaystackGateway]: (real: PaystackGateway[M]) => PaystackGateway[M]
}>

/** The shared fake, its creations recorded, one runner's calls optionally wrapped. */
function paystack() {
  const fake = createFakeTransport()
  const made: { customers: string[]; accounts: string[] } = { customers: [], accounts: [] }
  const transport = (hooks: Hooks = {}): PaystackTransport => ({
    kind: 'scripted',
    bind: (key, scope) => {
      const g = fake.bind(key, scope)
      const recorded: PaystackGateway = {
        ...g,
        createCustomer: async (input) => {
          const r = await g.createCustomer(input)
          if (r.ok) made.customers.push(r.data.code)
          return r
        },
        createDedicatedAccount: async (input) => {
          const r = await g.createDedicatedAccount(input)
          if (r.ok) made.accounts.push(input.customer)
          return r
        },
      }
      const wrapped = { ...recorded }
      for (const [name, hook] of Object.entries(hooks)) {
        const m = name as keyof PaystackGateway
        // Each hook is typed to its own method by `Hooks`.
        Object.assign(wrapped, { [m]: (hook as (r: unknown) => unknown)(recorded[m]) })
      }
      return wrapped
    },
  })
  return { made, transport }
}

const run = (w: { org: string; entity: string }, transport: PaystackTransport, minutes = 0) =>
  runVirtualAccounts(db, w.org, w.entity, {
    transport,
    sleep: noSleep,
    now: () => at(minutes),
    batch: 3,
    maxRows: 3,
  })

describe('two virtual account runners at once', () => {
  // One run a company at a time (the company lease): the second finds it busy and calls nothing;
  // the next run after the first takes the rest.
  it('one holds the company while mid-call; the next run takes the rest', T, async () => {
    const w = await committed(6)
    const p = paystack()
    const inCall = gate()
    const release = gate()
    const slow = p.transport({
      createCustomer: (real) => async (input) => {
        inCall.open()
        await release.opened
        return real(input)
      },
    })
    const first = run(w, slow)
    await inCall.opened
    const second = await run(w, p.transport())
    expect(second).toMatchObject({ outcome: 'busy', assigned: 0, dropped: 0 })
    release.open()
    expect(await first).toMatchObject({ assigned: 3, dropped: 0 })
    expect(await run(w, p.transport())).toMatchObject({ assigned: 3, dropped: 0 })
    expect(new Set(p.made.accounts).size).toBe(6)
    expect(p.made.accounts).toHaveLength(6)
    expect((await vasOf(db, w.org)).map((r) => r.status)).toEqual(Array(6).fill('active'))
  })

  it('started at the same instant never make two accounts for one buyer', T, async () => {
    const w = await committed(5)
    const p = paystack()
    await Promise.all([run(w, p.transport()), run(w, p.transport())])
    await run(w, p.transport(), 1)
    expect(p.made.accounts).toHaveLength(new Set(p.made.accounts).size)
    expect(p.made.accounts).toHaveLength(5)
  })

  it(
    'a lease that runs out mid-call: the second adopts, the first result is dropped',
    T,
    async () => {
      const w = await committed(1)
      const p = paystack()
      const inCall = gate()
      const release = gate()
      // Paystack makes the account, but its answer reaches the first runner three minutes later.
      const slow = p.transport({
        createDedicatedAccount: (real) => async (input) => {
          const answer = await real(input)
          inCall.open()
          await release.opened
          return answer
        },
      })
      const first = run(w, slow)
      await inCall.opened
      expect(await run(w, p.transport(), 3)).toMatchObject({ assigned: 1 })
      release.open()
      expect(await first).toMatchObject({ assigned: 0, dropped: 1 })
      expect(p.made.accounts).toHaveLength(1)
      expect(await auditsOf(db, w.org, 'finance.virtual_account.assigned')).toHaveLength(1)
    },
  )

  it('a timeout after Paystack made the account is adopted by the next run', T, async () => {
    const w = await committed(1)
    const p = paystack()
    const lost = p.transport({
      createDedicatedAccount: (real) => async (input) => {
        await real(input)
        return paystackFailure('unavailable', 0)
      },
    })
    expect(await run(w, lost)).toMatchObject({ outcome: 'paused', deferred: 1 })
    expect(await run(w, p.transport(), 2)).toMatchObject({ assigned: 1 })
    expect(p.made.accounts).toHaveLength(1)
  })
})
