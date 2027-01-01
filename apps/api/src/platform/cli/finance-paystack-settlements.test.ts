import { addDays, lagosTodayIso } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { paystackFailure } from '@/integrations/paystack/scripted'
import {
  lineOf,
  paystackScript,
  type SettlementsWorld,
  settlementOf,
  settlementsOf,
  settlementsWorld,
} from '@/modules/finance/paystack/settlements/settlements.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { memoryIo } from './io'
import { runCommand } from './run'

// `pnpm finance paystack-settlements` (Finance slice 13 plan §2 rule 2, §5; decision 0092): every
// organization's Paystack accounts, one at a time; one that fails is counted and the rest carry
// on. Counts only, never a name.

const T = { timeout: 180_000 }

/** 07:00 in Lagos today: the hourly job's first run reads every account (time-of-day proof). */
const SEVEN_LAGOS = () => new Date(`${lagosTodayIso()}T06:00:00.000Z`)

async function run(
  db: DbOrTx,
  o: { paystack?: PaystackTransport; scheduled?: boolean; by?: string; now?: () => Date } = {},
) {
  const io = memoryIo([])
  const args = ['paystack-settlements', ...(o.by ? ['--by', o.by] : [])]
  const code = await runCommand('finance', args, {
    db,
    io,
    operator: 'cron@api-1',
    mailer: createMemoryTransport(),
    storage: createMemoryStorage(),
    paystack: o.paystack,
    now: o.now ?? SEVEN_LAGOS,
    scheduled: o.scheduled ?? true,
  })
  return { code, line: io.output.at(-1) ?? '' }
}

/** Accounts other test files committed are held, so only these worlds are read, and first. */
async function onlyThese(db: DbOrTx, worlds: SettlementsWorld[]) {
  const mine = sql.join(
    worlds.map((w) => sql`${w.org.id}::uuid`),
    sql`, `,
  )
  await db.execute(sql`insert into paystack_settlement_pulls (organization_id, entity_id,
      account_ref, mode, last_tried_at, lease_until)
    select distinct organization_id, entity_id, account_ref, mode, now(),
      now() + interval '1 hour'
    from paystack_connections
    where gateway_account_id is not null and organization_id not in (${mine})
    on conflict on constraint paystack_settlement_pulls_lineage_unique
    do update set last_tried_at = now(), lease_until = now() + interval '1 hour'`)
}

/** One Paystack per organization, as each has its own key. */
const byOrganization = (of: Map<string, PaystackTransport>): PaystackTransport => ({
  kind: 'scripted',
  bind: (key, scope) => {
    const t = of.get(scope?.organizationId ?? '') ?? paystackScript({})
    return t.bind(key, scope)
  },
})

const broken: PaystackTransport = {
  kind: 'scripted',
  bind: () =>
    ({
      listSettlements: async () => {
        throw new Error('connection reset')
      },
    }) as unknown as ReturnType<PaystackTransport['bind']>,
}

async function three(tx: DbOrTx) {
  const a = await settlementsWorld(tx)
  const b = await settlementsWorld(tx)
  const c = await settlementsWorld(tx)
  await onlyThese(tx, [a, b, c])
  const paid = await c.paid('1000.00')
  const s = settlementOf('700.00')
  const good = paystackScript({ settlements: [[s]], lines: { [s.id]: [[lineOf(paid)]] } })
  return { a, b, c, good }
}

describe('finance paystack-settlements', T, () => {
  it('reads an account once a day from 06:00 Lagos, and again only once its wait has passed', () =>
    withRollback(async (tx) => {
      const { a, b, c, good } = await three(tx)
      const mine = sql`organization_id in (${a.org.id}, ${b.org.id}, ${c.org.id})`
      // Yesterday in Lagos: claiming checks a backoff against the database's now(), so every
      // instant this test runs at must already have passed, whatever the hour the suite runs.
      const day = addDays(lagosTodayIso(), -1)
      const at = (utc: string) => () => new Date(`${day}T${utc}:00.000Z`)
      const paystack = byOrganization(new Map([[c.org.id, good]]))
      // Other test files may commit Paystack accounts while this runs, so count only ours:
      // the accounts this run tried (now() is fixed inside the rolled-back transaction).
      const SEEN = '2000-01-01T00:00:00Z'
      const tried = async (o: Parameters<typeof run>[1]) => {
        await tx.execute(sql`update paystack_settlement_pulls set last_tried_at = ${SEEN}
          where ${mine}`)
        await run(tx, o)
        const r = await tx.execute<{ n: number }>(sql`select count(*)::int as n
          from paystack_settlement_pulls where ${mine} and last_tried_at is distinct from ${SEEN}
            and last_tried_at is not null`)
        return r.rows[0]?.n ?? 0
      }
      // 05:30 Lagos: not yet.
      expect(await tried({ paystack, now: at('04:30') })).toBe(0)
      await run(tx, { paystack, now: at('05:30') })
      expect(await settlementsOf(tx, c.org.id)).toHaveLength(1)
      // Read today already (its last_ok_at is now, after 06:00 Lagos): the next hour leaves it.
      await tx.execute(sql`update paystack_settlement_pulls set last_ok_at = ${`${day}T05:30:00Z`}
        where ${mine}`)
      expect(await tried({ paystack, now: at('06:30') })).toBe(0)
      // A failed read waiting until 07:00 UTC is due again then, not before.
      await tx.execute(sql`update paystack_settlement_pulls set last_ok_at = null,
        next_at = ${`${day}T07:00:00Z`} where ${mine}`)
      expect(await tried({ paystack, now: at('06:45') })).toBe(0)
      expect(await tried({ paystack, now: at('07:05') })).toBe(3)
    }))

  it('reads every organization, counting failures without stopping at them', () =>
    withRollback(async (tx) => {
      const { a, b, c, good } = await three(tx)
      const refused = paystackScript({ failList: paystackFailure('rejected', 401) })
      const { code, line } = await run(tx, {
        paystack: byOrganization(
          new Map<string, PaystackTransport>([
            [a.org.id, broken],
            [b.org.id, refused],
            [c.org.id, good],
          ]),
        ),
      })
      expect(code).toBe(0)
      expect(line).toMatch(
        /Settlements stored: 1 \(flagged 0\).*Key refused: 1\. Paystack didn't answer: 1\. Left for the next run: 0\.$/,
      )
      expect(line).not.toMatch(/Victoria|Adaeze/)
      expect(await settlementsOf(tx, c.org.id)).toHaveLength(1)
      expect(await settlementsOf(tx, a.org.id)).toEqual([])
      const pulls = await tx.execute<{ organization_id: string; failures: number }>(sql`
        select organization_id, failures from paystack_settlement_pulls
        where organization_id in (${a.org.id}, ${b.org.id}, ${c.org.id})`)
      const failures = new Map(pulls.rows.map((r) => [r.organization_id, r.failures]))
      expect([a, b, c].map((w) => failures.get(w.org.id))).toEqual([1, 1, 0])
    }))

  it('carries on when the database refuses one account’s claim', () =>
    withRollback(async (tx) => {
      const { a, c, good } = await three(tx)
      const failing = new Proxy(tx, {
        get(target, property) {
          if (property !== 'execute') {
            const value = Reflect.get(target, property)
            return typeof value === 'function' ? value.bind(target) : value
          }
          return (query: SQL) => {
            const q = new PgDialect().sqlToQuery(query)
            const claim = q.sql.includes('insert into paystack_settlement_pulls')
            return claim && q.params.includes(a.org.id)
              ? Promise.reject(new Error('connection lost'))
              : target.execute(query)
          }
        },
      })
      const { code } = await run(failing, {
        paystack: byOrganization(new Map([[c.org.id, good]])),
      })
      expect(code).toBe(0)
      expect(await settlementsOf(tx, c.org.id)).toHaveLength(1)
    }))

  it('leaves the rest for the next run once 5 minutes are up', () =>
    withRollback(async (tx) => {
      const { c, good } = await three(tx)
      const start = SEVEN_LAGOS().getTime()
      let calls = 0
      // The clock jumps past the budget after the first account's check.
      const now = () => new Date(start + (calls++ < 2 ? 0 : 6 * 60_000))
      const { line } = await run(tx, {
        paystack: byOrganization(new Map([[c.org.id, good]])),
        now,
      })
      expect(line).toMatch(/Left for the next run: [1-9]\d*\.$/)
      expect(await settlementsOf(tx, c.org.id)).toEqual([])
    }))

  it('needs a super-admin by hand, and Paystack to be configured', () =>
    withRollback(async (tx) => {
      const paystack = paystackScript({})
      expect((await run(tx, { paystack, scheduled: false })).code).toBe(1)
      expect((await run(tx, { paystack, scheduled: false, by: 'nobody@example.com' })).code).toBe(1)
      expect((await run(tx, {})).code).toBe(1)
    }))
})
