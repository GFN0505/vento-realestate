import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, platformAuditEvents } from '@/db/schema'
import { pgErrorCode } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { createEntity, createMember, createOrganization, createSuperAdmin } from '@/test/factories'
import { clientAs, consoleClientAs } from '@/test/router-client'

// Payments → Paystack on or off in the console (three ways to get paid, plan §9a; B6): each
// change is previewed, needs a reason, runs once per key, is in Vento's activity, and (for one
// company) on the organization's own trail in plain words and emailed to its owners, with the
// words staff chose for customers and never the internal reason. A customer can't reach any of it.

const key = () => ({ idempotencyKey: randomUUID() })
const FOR_COMPANIES = 'Card payments are off for now. Bank transfer still works.'
const INTERNAL = 'Fraud review FR-7 (internal)'

async function setup(tx: DbOrTx) {
  const admin = await createSuperAdmin(tx)
  const org = await createOrganization(tx)
  const company = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
  const { client, mailer } = consoleClientAs(tx, admin)
  return { admin, org, company, console: client.console.paystack, mailer }
}

describe('all Paystack, everyone', () => {
  it('starts on, turns off with the words companies see, and is in the activity', () =>
    withRollback(async (tx) => {
      const { console: ps, admin } = await setup(tx)
      const before = await ps.get()
      expect(before.all).toMatchObject({ isOn: true })
      expect(before.vento).toMatchObject({ available: false })
      const input = { scope: 'all' as const, isOn: false, customerMessage: FOR_COMPANIES }
      const preview = await ps.setSwitch.preview(input)
      expect(preview.lines[0]).toMatchObject({ tone: 'danger' })
      expect(preview.lines.map((l) => l.text).join(' ')).toContain(FOR_COMPANIES)
      const done = await ps.setSwitch.apply({
        ...input,
        expected: preview.expected,
        reason: INTERNAL,
        ...key(),
      })
      expect(done.message).toBe(
        'All Paystack is off for everyone. Money already on its way is still recorded.',
      )
      const after = await ps.get()
      expect(after.all).toMatchObject({
        isOn: false,
        byName: admin.name,
        reason: INTERNAL,
        customerMessage: FOR_COMPANIES,
      })
      expect(after.recentChanges[0]).toMatchObject({
        summary: 'Turned all Paystack off for everyone',
        change: 'on → off',
        reason: INTERNAL,
      })
    }))

  it('needs the words companies see to turn it off, and refuses a change that changes nothing', () =>
    withRollback(async (tx) => {
      const { console: ps } = await setup(tx)
      await expect(ps.setSwitch.preview({ scope: 'all', isOn: false })).rejects.toMatchObject({
        code: 'CONFLICT',
        message: "Add the words companies' Paystack cards will show.",
      })
      await expect(ps.setSwitch.preview({ scope: 'all', isOn: true })).rejects.toMatchObject({
        code: 'CONFLICT',
        message: 'All Paystack is already on for everyone.',
      })
    }))

  it('answers the same key with the first answer, and a stale preview names who moved it', () =>
    withRollback(async (tx) => {
      const { console: ps, admin } = await setup(tx)
      const input = { scope: 'all' as const, isOn: false, customerMessage: FOR_COMPANIES }
      const { expected } = await ps.setSwitch.preview(input)
      const apply = { ...input, expected, reason: INTERNAL, ...key() }
      const first = await ps.setSwitch.apply(apply)
      expect(await ps.setSwitch.apply(apply)).toEqual(first)
      const rows = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from paystack_switches where scope = 'all' and changed_by_user_id = ${admin.id}`)
      expect(rows.rows[0]?.n).toBe(1)
      // A second person with the same (now old) preview: stale, not a second row.
      const other = await createSuperAdmin(tx)
      const theirs = consoleClientAs(tx, other).client.console.paystack
      await expect(
        theirs.setSwitch.apply({ ...input, expected, reason: 'Also turning it off', ...key() }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'platform_stale' } })
    }))
})

describe('one company', () => {
  it('stops it, emails its owners the words for customers, and tells the organization', () =>
    withRollback(async (tx) => {
      const { console: ps, org, company, mailer } = await setup(tx)
      const input = {
        organizationId: org.id,
        entityId: company.id,
        customerMessage: FOR_COMPANIES,
      }
      const { expected } = await ps.stopCompany.preview(input)
      expect(expected).toEqual({ stopId: null })
      const done = await ps.stopCompany.apply({ ...input, expected, reason: INTERNAL, ...key() })
      expect(done.message).toBe(
        'Paystack is paused for Victoria Gardens Dev. Ltd. Its owners are emailed.',
      )
      const [email, ...more] = mailer.to(org.owner.email)
      expect(more).toEqual([])
      expect(email?.subject).toBe(
        `${org.name}: Vento Real Estate paused Paystack for Victoria Gardens Dev. Ltd`,
      )
      expect(email?.text).toContain(FOR_COMPANIES)
      expect(email?.text).not.toContain('FR-7')
      const trail = await tx
        .select({
          action: auditEvents.action,
          actor: auditEvents.actorName,
          meta: auditEvents.metadata,
        })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            eq(auditEvents.action, 'finance.paystack.paused_by_vento'),
          ),
        )
      expect(trail).toEqual([
        {
          action: 'finance.paystack.paused_by_vento',
          actor: 'Vento Real Estate',
          meta: {
            message: `Vento Real Estate paused Paystack for Victoria Gardens Dev. Ltd: ${FOR_COMPANIES}`,
          },
        },
      ])
      const stops = await ps.stops({})
      expect(stops.items).toContainEqual(
        expect.objectContaining({
          organization: { id: org.id, name: org.name },
          company: { id: company.id, name: 'Victoria Gardens Dev. Ltd' },
          reason: INTERNAL,
          connected: false,
        }),
      )
      const options = await ps.companies({ organizationId: org.id })
      expect(options.find((o) => o.id === company.id)?.stopId).toEqual(expect.any(String))
    }))

  it('starts it again with its own reason, once, and refuses a start with nothing stopped', () =>
    withRollback(async (tx) => {
      const { console: ps, org, company, mailer } = await setup(tx)
      const input = { organizationId: org.id, entityId: company.id, customerMessage: FOR_COMPANIES }
      const stop = await ps.stopCompany.preview(input)
      await ps.stopCompany.apply({ ...input, expected: stop.expected, reason: INTERNAL, ...key() })
      const back = { ...input, customerMessage: 'Paystack is back on. Thank you.' }
      const start = await ps.startCompany.preview(back)
      await ps.startCompany.apply({
        ...back,
        expected: start.expected,
        reason: 'Cleared',
        ...key(),
      })
      expect(mailer.to(org.owner.email).map((m) => m.subject)).toEqual([
        `${org.name}: Vento Real Estate paused Paystack for Victoria Gardens Dev. Ltd`,
        `${org.name}: Paystack is back on for Victoria Gardens Dev. Ltd`,
      ])
      await expect(ps.startCompany.preview(back)).rejects.toMatchObject({
        code: 'CONFLICT',
        message: "Paystack isn't paused for Victoria Gardens Dev. Ltd.",
      })
      const rows = await tx.execute<{ cleared: boolean; cleared_reason: string | null }>(sql`
        select cleared_at is not null as cleared, cleared_reason from paystack_company_stops
        where organization_id = ${org.id}`)
      expect(rows.rows).toEqual([{ cleared: true, cleared_reason: 'Cleared' }])
    }))

  it('is NOT_FOUND for a company of another organization, and for an unknown organization', () =>
    withRollback(async (tx) => {
      const { console: ps, org } = await setup(tx)
      const other = await createOrganization(tx)
      const theirs = await createEntity(tx, other)
      const input = { organizationId: org.id, entityId: theirs.id, customerMessage: FOR_COMPANIES }
      await expect(ps.stopCompany.preview(input)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        ps.stopCompany.apply({ ...input, expected: { stopId: null }, reason: INTERNAL, ...key() }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        ps.companies({ organizationId: '01936f1e-8b2a-7c3d-9e4f-000000000000' }),
      ).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const audits = await tx
        .select({ id: platformAuditEvents.id })
        .from(platformAuditEvents)
        .where(eq(platformAuditEvents.organizationId, other.id))
      expect(audits).toEqual([])
    }))
})

describe('who can reach it', () => {
  it('a customer owner, even of the stopped company, gets NOT_FOUND from every control', () =>
    withRollback(async (tx) => {
      const { org, company } = await setup(tx)
      const finance = await createMember(tx, org, { role: 'finance' })
      for (const user of [org.owner, finance.user]) {
        const { client } = clientAs(tx, user, { activeOrganizationId: org.id })
        const ps = client.console.paystack
        const input = { organizationId: org.id, entityId: company.id, customerMessage: 'Off' }
        for (const call of [
          () => ps.get(),
          () => ps.stops({}),
          () => ps.setSwitch.preview({ scope: 'all', isOn: false, customerMessage: 'Off now' }),
          () =>
            ps.stopCompany.apply({ ...input, expected: { stopId: null }, reason: 'x', ...key() }),
        ]) {
          await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
      const rows = await tx.execute(sql`select 1 from paystack_company_stops
        where organization_id = ${org.id}`)
      expect(rows.rows).toEqual([])
    }))
})

describe('the tables', () => {
  async function refusal(tx: DbOrTx, statement: ReturnType<typeof sql>) {
    try {
      await tx.transaction((s) => s.execute(statement))
      return null
    } catch (error) {
      const cause = (error as { cause?: { constraint?: string } }).cause
      return { code: pgErrorCode(error), constraint: cause?.constraint }
    }
  }

  it('refuses any change or removal of a switch row, and a fork of the chain', () =>
    withRollback(async (tx) => {
      const { console: ps } = await setup(tx)
      const input = { scope: 'all' as const, isOn: false, customerMessage: FOR_COMPANIES }
      const { expected } = await ps.setSwitch.preview(input)
      await ps.setSwitch.apply({ ...input, expected, reason: INTERNAL, ...key() })
      const guard = { code: '23514', constraint: 'paystack_switches_append_only' }
      expect(await refusal(tx, sql`update paystack_switches set is_on = true`)).toEqual(guard)
      expect(await refusal(tx, sql`delete from paystack_switches`)).toEqual(guard)
      // A second row following the same one (two staff at once, without the lock).
      const admin = await createSuperAdmin(tx)
      expect(
        await refusal(
          tx,
          sql`insert into paystack_switches (scope, is_on, previous_id, reason, changed_by_user_id)
            select 'all', true, previous_id, 'fork', ${admin.id} from paystack_switches
            where scope = 'all' order by created_at desc limit 1`,
        ),
      ).toEqual({ code: '23505', constraint: 'paystack_switches_follows_once' })
    }))

  it('lets a stop be cleared once and never removed or rewritten', () =>
    withRollback(async (tx) => {
      const { console: ps, org, company } = await setup(tx)
      const input = { organizationId: org.id, entityId: company.id, customerMessage: FOR_COMPANIES }
      const { expected } = await ps.stopCompany.preview(input)
      await ps.stopCompany.apply({ ...input, expected, reason: INTERNAL, ...key() })
      const guard = { code: '23514', constraint: 'paystack_company_stops_flow' }
      const mine = sql`organization_id = ${org.id}`
      expect(await refusal(tx, sql`delete from paystack_company_stops where ${mine}`)).toEqual(
        guard,
      )
      expect(
        await refusal(
          tx,
          sql`update paystack_company_stops set reason = 'rewritten' where ${mine}`,
        ),
      ).toEqual(guard)
      // A second live stop for the same company.
      expect(
        await refusal(
          tx,
          sql`insert into paystack_company_stops (organization_id, entity_id, reason,
            customer_message, stopped_by_user_id)
            select organization_id, entity_id, 'again', 'again', stopped_by_user_id
            from paystack_company_stops where ${mine}`,
        ),
      ).toEqual({ code: '23505', constraint: 'paystack_company_stops_live_unique' })
    }))
})
