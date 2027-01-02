import { PAYSTACK_PAUSED_WORDS, paystackCompaniesInput, SYSTEM_ROLE_KEYS } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, members, platformAuditEvents } from '@/db/schema'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import {
  newestSwitch,
  previewStart,
  setCompany,
  setSwitch,
  startsOn,
} from '@/platform/operations/paystack-switches'
import type { PlatformActor } from '@/platform/platform-audit'
import { withRollback } from '@/test/db'
import { createEntity, createMember, createOrganization, createSuperAdmin } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { disconnectPaystack } from './disconnect'
import { checkDueCheckouts } from './money/checkout-sweep'
import { payWorld, receiptsOf } from './money/pay.test-world'
import { testKey, WEB_ORIGIN } from './paystack.test-world'
import { paystackCompanies } from './read'
import {
  lineOf,
  settlementOf,
  settlementsOf,
  settlementsWorld,
} from './settlements/settlements.test-world'
import { paystackStopped } from './stops'
import { printableVirtualAccounts } from './virtual-accounts/printable'
import { vaWorld } from './virtual-accounts/virtual-accounts.test-world'

// B6 gaps (plan §9a): the `vento` seam with each control, money paths that must ignore the
// controls (sweep, settlements), mid-run pauses, history, emails, who can't reach the controls,
// and what staff still see while paused.

const T = { timeout: 120_000 }
const ALL_ON = { has: () => true }
const WORDS = 'Card payments are paused while we check something.'
const BACK = 'Card payments through Paystack are back on.'

async function staff(tx: DbOrTx, name?: string): Promise<PlatformActor> {
  const admin = await createSuperAdmin(tx, name ? { name } : undefined)
  return { userId: admin.id, name: admin.name, channel: 'console', operator: 'test' }
}

const everyone = (tx: DbOrTx, actor: PlatformActor, isOn: boolean) =>
  setSwitch(tx, actor, {
    scope: 'all',
    isOn,
    reason: 'Incident (internal)',
    ...(!isOn && { customerMessage: WORDS }),
  })

/** The `vento` switch set to `isOn`, whatever the race test committed before. */
async function vento(tx: DbOrTx, actor: PlatformActor, isOn: boolean) {
  const current = await newestSwitch(tx, 'vento')
  if ((current?.isOn ?? startsOn('vento')) === isOn) return
  await setSwitch(tx, actor, {
    scope: 'vento',
    isOn,
    reason: 'Vento switch',
    ...(!isOn && { customerMessage: WORDS }),
  })
}

const company = (
  tx: DbOrTx,
  actor: PlatformActor,
  w: { org: { id: string }; victoria: { id: string } },
  stop: boolean,
  reason = 'Review (internal)',
) =>
  setCompany(
    tx,
    actor,
    {
      organizationId: w.org.id,
      entityId: w.victoria.id,
      customerMessage: stop ? WORDS : BACK,
      reason,
    },
    stop,
  )

describe('each control against each kind of Paystack', T, () => {
  // [all on, vento on, company stopped, own stopped, vento stopped]
  it.each([
    [true, true, false, false, false],
    [true, false, false, false, true],
    [false, true, false, true, true],
    [false, false, false, true, true],
    [true, true, true, true, true],
    [true, false, true, true, true],
    [false, true, true, true, true],
    [false, false, true, true, true],
  ])('all %s, vento %s, company stopped %s', (all, ventoOn, stopped, own, ventoStopped) =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const entity = await createEntity(tx, org)
      const w = { org, victoria: entity }
      const actor = await staff(tx)
      // `all` before `vento`, the one order every file takes the two switches' locks in.
      if (!all) await everyone(tx, actor, false)
      await vento(tx, actor, ventoOn)
      if (stopped) await company(tx, actor, w, true)
      expect(await paystackStopped(tx, org.id, entity.id, 'own')).toBe(own)
      expect(await paystackStopped(tx, org.id, entity.id, 'vento')).toBe(ventoStopped)
    }),
  )
})

describe('reconnecting while all Paystack is off', T, () => {
  it('stays off: no card, no new accounts, on the new connection too', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      await everyone(tx, await staff(tx), false)
      const head = (
        await tx.execute<{ id: string; version: number }>(sql`select id, version
          from paystack_connections where organization_id = ${w.org.id} and status = 'live'`)
      ).rows[0]
      if (!head) throw new Error('not connected')
      await disconnectPaystack(w.ctx.tunde, { connectionId: head.id, version: head.version })
      await w.connect({ key: testKey('Again') })
      expect(await paystackStopped(tx, w.org.id, w.victoria.id)).toBe(true)
      await w.seed()
      expect((await w.run()).outcome).toBe('stopped')
    }))
})

describe('money already on its way', T, () => {
  it('the sweep still finds and receipts a card payment while everything is off', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { page: true })
      const token = await w.tokenOf()
      const reference = w.referenceOf(await w.post(token, '250000'))
      const actor = await staff(tx)
      await everyone(tx, actor, false)
      await company(tx, actor, w, true)
      w.pay(reference)
      await w.age(reference, 3)
      expect(await checkDueCheckouts(w.deps(w.fake))).toMatchObject({ paid: 1 })
      const receipts = await receiptsOf(tx, w.org.id, w.adaezeSale)
      expect(receipts.map((r) => r.amount)).toEqual(['250000.00'])
    }))

  it('settlements are still read and stored while everything is off', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const paid = await w.paid('500000.00')
      const actor = await staff(tx)
      await everyone(tx, actor, false)
      await company(tx, actor, w, true)
      const s = settlementOf('499700.00')
      const run = await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(paid)]] } })
      expect(run).toMatchObject({ outcome: 'done', stored: 1, flagged: 0 })
      expect(await settlementsOf(tx, w.org.id)).toHaveLength(1)
    }))
})

describe('the account runner', T, () => {
  /** Two more buyers of Victoria waiting for an account, beside what vaWorld has. */
  async function twoWaiting(tx: DbOrTx) {
    const w = await vaWorld(tx)
    await w.connect()
    await w.sell('A-02', w.adaeze.id)
    await w.sell('A-03', w.chidi.id)
    await w.seed()
    return w
  }
  const rows = async (tx: DbOrTx, orgId: string) =>
    (
      await tx.execute<{ status: string; attempts: number }>(sql`select status::text as status,
        attempts from virtual_accounts where organization_id = ${orgId} order by status`)
    ).rows

  it('leaves rows waiting, untouched, and gives them accounts after the company is started', () =>
    withRollback(async (tx) => {
      const w = await twoWaiting(tx)
      const actor = await staff(tx)
      await company(tx, actor, w, true)
      expect(await w.run()).toMatchObject({ outcome: 'stopped', assigned: 0, failed: 0 })
      expect(await rows(tx, w.org.id)).toEqual([
        { status: 'pending', attempts: 0 },
        { status: 'pending', attempts: 0 },
      ])
      await company(tx, actor, w, false)
      expect(await w.run()).toMatchObject({ outcome: 'done', assigned: 2 })
    }))

  it('makes no further accounts once a pause lands in the middle of a run', () =>
    withRollback(async (tx) => {
      const w = await twoWaiting(tx)
      const actor = await staff(tx)
      let made = 0
      const pausing: PaystackTransport = {
        kind: w.fake.kind,
        bind: (key) => {
          const g = w.fake.bind(key)
          return {
            ...g,
            createDedicatedAccount: async (input) => {
              const answer = await g.createDedicatedAccount(input)
              if (++made === 1) await company(tx, actor, w, true)
              return answer
            },
          }
        },
      }
      await w.run({ transport: pausing })
      expect(made).toBe(1)
    }))
})

describe('printed accounts in a batch', T, () => {
  it('drops only the paused company’s buyers', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await w.connect()
      await w.sell('A-02', w.adaeze.id)
      await w.seed()
      await w.run()
      const other = await settlementsWorld(tx)
      await company(tx, await staff(tx), w, true)
      const read = (x: { org: { id: string }; victoria: { id: string }; adaeze: { id: string } }) =>
        printableVirtualAccounts(
          tx,
          x.org.id,
          [{ entityId: x.victoria.id, contactId: x.adaeze.id }],
          { features: ALL_ON, liveKeys: false },
        )
      expect((await read(w)).size).toBe(0)
      expect((await read(other)).size).toBe(1)
    }))
})

describe('history: stop, start, stop again', T, () => {
  it('keeps both stops, one live, with Vento’s activity and the company’s trail in order', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const entity = await createEntity(tx, org)
      const w = { org, victoria: entity }
      const actor = await staff(tx)
      await company(tx, actor, w, true, 'First stop')
      await company(tx, actor, w, false, 'First start')
      await company(tx, actor, w, true, 'Second stop')
      const stops = await tx.execute<{ reason: string; cleared: string | null }>(sql`
        select reason, cleared_reason as cleared from paystack_company_stops
        where organization_id = ${org.id} order by id`)
      expect(stops.rows).toEqual([
        { reason: 'First stop', cleared: 'First start' },
        { reason: 'Second stop', cleared: null },
      ])
      const platform = await tx
        .select({ action: platformAuditEvents.action, reason: platformAuditEvents.reason })
        .from(platformAuditEvents)
        .where(eq(platformAuditEvents.organizationId, org.id))
        .orderBy(platformAuditEvents.id)
      expect(platform).toEqual([
        { action: 'paystack.company_stopped', reason: 'First stop' },
        { action: 'paystack.company_started', reason: 'First start' },
        { action: 'paystack.company_stopped', reason: 'Second stop' },
      ])
      const trail = await tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            eq(auditEvents.actorName, 'Vento Real Estate'),
          ),
        )
        .orderBy(auditEvents.id)
      expect(trail.map((r) => r.action)).toEqual([
        'finance.paystack.paused_by_vento',
        'finance.paystack.resumed_by_vento',
        'finance.paystack.paused_by_vento',
      ])
    }))

  it('refuses a start previewed before someone else started and stopped again', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const entity = await createEntity(tx, org)
      const w = { org, victoria: entity }
      const ada = await staff(tx)
      const tunde = await staff(tx, 'Tunde Bello')
      await company(tx, ada, w, true)
      const input = { organizationId: org.id, entityId: entity.id, customerMessage: BACK }
      const { expected } = await previewStart(tx, input)
      await company(tx, tunde, w, false)
      await company(tx, tunde, w, true)
      await expect(
        setCompany(tx, ada, { ...input, reason: 'Cleared', expected }, false),
      ).rejects.toMatchObject({ kind: 'stale' })
      expect(await paystackStopped(tx, org.id, entity.id)).toBe(true)
    }))

  it('chains the everyone switch off, on, off, each row following the last', () =>
    withRollback(async (tx) => {
      const actor = await staff(tx)
      const ids: (string | null)[] = []
      for (const isOn of [false, true, false]) {
        await everyone(tx, actor, isOn)
        ids.push((await newestSwitch(tx, 'all'))?.id ?? null)
      }
      const r = await tx.execute<{ id: string; previous_id: string | null }>(sql`
        select id, previous_id from paystack_switches
        where changed_by_user_id = ${actor.userId} order by id`)
      expect(r.rows.map((x) => x.id)).toEqual(ids)
      expect(r.rows.slice(1).map((x) => x.previous_id)).toEqual(ids.slice(0, 2))
    }))
})

describe('the paused email', T, () => {
  it('goes to current owners who cover the company only, without the staff name or reason', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const entity = await createEntity(tx, org)
      const other = await createEntity(tx, org)
      const second = await createMember(tx, org, { role: 'owner' })
      await createMember(tx, org, { role: 'owner', entityIds: [other.id] })
      const gone = await createMember(tx, org, { role: 'owner' })
      await tx
        .update(members)
        .set({ status: 'removed', removedAt: new Date() })
        .where(eq(members.id, gone.member.id))
      await createMember(tx, org, { role: 'finance' })
      const actor = await staff(tx, 'Kemi Staffname')
      const { emails } = await company(tx, actor, { org, victoria: entity }, true, 'FR-9 secret')
      expect(emails.map((e) => e.to).sort()).toEqual([org.owner.email, second.user.email].sort())
      expect(emails[0]?.text).toContain(WORDS)
      expect(emails[0]?.text).toContain(PAYSTACK_PAUSED_WORDS.stillWorks)
      expect(JSON.stringify(emails)).not.toMatch(/FR-9|Kemi Staffname/)
      expect(emails[0]?.text).toContain(`/settings/integrations?company=${entity.id}`)
    }))

  it('says nothing starts yet when a company is started while all Paystack is off', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const w = { org, victoria: await createEntity(tx, org) }
      const actor = await staff(tx)
      await company(tx, actor, w, true)
      await everyone(tx, actor, false)
      const { emails } = await company(tx, actor, w, false)
      expect(emails[0]?.text).toContain('All Paystack is still off for everyone')
    }))

  it('Finance’s card names the company’s own pause first, then the everyone one once started', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const actor = await staff(tx)
      await everyone(tx, actor, false)
      await company(tx, actor, w, true)
      const paused = async () => {
        const page = await paystackCompanies(w.ctx.owner, paystackCompaniesInput.parse({}), {
          webOrigin: WEB_ORIGIN,
        })
        return page.items.find((c) => c.entity.id === w.victoria.id)?.paused?.by ?? null
      }
      expect(await paused()).toBe('company')
      await company(tx, actor, w, false)
      expect(await paused()).toBe('everyone')
      await everyone(tx, actor, true)
      expect(await paused()).toBeNull()
    }))
})

describe('no customer reaches either control, whatever their role', T, () => {
  it('gets NOT_FOUND from all nine console procedures and changes nothing', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const entity = await createEntity(tx, org)
      const users = [org.owner]
      for (const role of SYSTEM_ROLE_KEYS) {
        if (role !== 'owner') users.push((await createMember(tx, org, { role })).user)
      }
      const before = (await newestSwitch(tx, 'all'))?.id ?? null
      const target = { organizationId: org.id, entityId: entity.id, customerMessage: WORDS }
      const change = { reason: 'Nope', idempotencyKey: '01936f1e-8b2a-7c3d-9e4f-000000000001' }
      const off = { scope: 'all' as const, isOn: false, customerMessage: WORDS }
      for (const user of users) {
        const ps = clientAs(tx, user, { activeOrganizationId: org.id }).client.console.paystack
        const calls = [
          () => ps.get(),
          () => ps.stops({}),
          () => ps.companies({ organizationId: org.id }),
          () => ps.setSwitch.preview(off),
          () => ps.setSwitch.apply({ ...off, ...change, expected: { switchId: null } }),
          () => ps.stopCompany.preview(target),
          () => ps.stopCompany.apply({ ...target, ...change, expected: { stopId: null } }),
          () => ps.startCompany.preview(target),
          () => ps.startCompany.apply({ ...target, ...change, expected: { stopId: entity.id } }),
        ]
        for (const call of calls) await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect((await newestSwitch(tx, 'all'))?.id ?? null).toBe(before)
      expect(await paystackStopped(tx, org.id, entity.id)).toBe(false)
    }))
})

// Coordinator decision 4 (1 Jan 2027): staff still see the buyer's own account on the sale while
// Paystack is paused (marked as paused by the web); only buyer-facing printing stops.
describe('the sale’s own account for staff while paused', T, () => {
  it.each(['company', 'everyone'] as const)('is still answered when paused for %s', (by) =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const actor = await staff(tx)
      if (by === 'company') await company(tx, actor, w, true)
      else await everyone(tx, actor, false)
      const account = await w
        .client(w.grace.user)
        .client.paystack.saleAccount({ subscriptionId: w.adaezeSale })
      expect(account).toMatchObject({ accountNumber: w.adaezeVa.accountNumber })
    }),
  )
})
