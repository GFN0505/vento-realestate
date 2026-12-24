import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APPROVAL_ACTION_KEYS, APPROVAL_ACTIONS } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { loadRules } from '@/approvals/rules'
import type { DbOrTx } from '@/db/client'
import { approvalRules, auditEvents, members } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { createOrganization as onboard } from '@/modules/onboarding/onboarding.service'
import { withRollback } from '@/test/db'
import { createMember, createOrganization, createUser, type TestOrg } from '@/test/factories'
import { OPENINGS_ACTION } from './approvals'

// The default rule for `finance.opening_balances.post` (Finance slice 3 plan §7, decision 0057),
// from the two places it comes from: sign-up (the catalog) and 0093's backfill, run again and
// again, on organizations with and without an owner, with a rule of their own, with two owners.

const file = resolve(import.meta.dirname, '../../../../drizzle/0093_books_start_guards.sql')
const backfill =
  readFileSync(file, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .find((s) => s.includes('WITH defaults')) ?? ''

const run = (tx: DbOrTx) => tx.execute(sql.raw(backfill))
const rules = (tx: DbOrTx, org: TestOrg) => loadRules(tx, org.id, OPENINGS_ACTION)
const shape = (list: Awaited<ReturnType<typeof rules>>) =>
  list.map((r) => [r.minAmount, r.entities, r.steps.map((s) => s.map((x) => x.name))])

async function counts(tx: DbOrTx, org: TestOrg) {
  const result = await tx.execute<Record<'rules' | 'steps' | 'roles' | 'audits', number>>(sql`
    select
      (select count(*) from approval_rules where organization_id = ${org.id}
        and action_key = ${OPENINGS_ACTION})::int as rules,
      (select count(*) from approval_rule_steps s join approval_rules r
        on r.organization_id = s.organization_id and r.id = s.rule_id
        where r.organization_id = ${org.id} and r.action_key = ${OPENINGS_ACTION})::int as steps,
      (select count(*) from approval_rule_step_roles sr join approval_rule_steps s
        on s.organization_id = sr.organization_id and s.id = sr.step_id
        join approval_rules r on r.organization_id = s.organization_id and r.id = s.rule_id
        where r.organization_id = ${org.id} and r.action_key = ${OPENINGS_ACTION})::int as roles,
      (select count(*) from audit_events where organization_id = ${org.id}
        and action = 'approval_rule.created'
        and metadata->>'actionKey' = ${OPENINGS_ACTION})::int as audits`)
  return result.rows[0] ?? { rules: -1, steps: -1, roles: -1, audits: -1 }
}

describe('the backfill statement', () => {
  it('is found, and is the last statement of 0093', () => {
    expect(backfill).toContain('finance.opening_balances.post')
    const last = readFileSync(file, 'utf8').split('--> statement-breakpoint').at(-1)?.trim()
    expect(last).toBe(backfill)
  })

  it('writes one rule, one step, one role and one audit event however many times it runs', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      expect(await counts(tx, org)).toEqual({ rules: 0, steps: 0, roles: 0, audits: 0 })
      for (let i = 0; i < 3; i++) await run(tx)
      expect(await counts(tx, org)).toEqual({ rules: 1, steps: 1, roles: 1, audits: 1 })
    }))

  it('names the first owner as its maker, and leaves the actor and the audit with the system', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const later = await createMember(tx, org, { role: 'owner', name: 'Second Owner' })
      await tx
        .update(members)
        .set({ joinedAt: new Date('2030-01-01T00:00:00Z') })
        .where(eq(members.id, later.member.id))
      await run(tx)
      const [rule] = await tx
        .select({ by: approvalRules.createdByMemberId })
        .from(approvalRules)
        .where(
          and(
            eq(approvalRules.organizationId, org.id),
            eq(approvalRules.actionKey, OPENINGS_ACTION),
          ),
        )
      expect(rule?.by).toBe(org.ownerMemberId)
      const [audit] = await tx
        .select({
          actor: auditEvents.actorUserId,
          name: auditEvents.actorName,
          label: auditEvents.targetLabel,
        })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            eq(auditEvents.action, 'approval_rule.created'),
          ),
        )
      expect(audit).toEqual({ actor: null, name: 'System', label: 'Post opening balances' })
    }))

  it('skips an organization whose owners have all been removed, and writes nothing for it', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await tx
        .update(members)
        .set({ status: 'removed', removedAt: new Date() })
        .where(eq(members.id, org.ownerMemberId))
      await run(tx)
      expect(await counts(tx, org)).toEqual({ rules: 0, steps: 0, roles: 0, audits: 0 })
    }))

  it('skips an organization whose only owner-level member is not an owner', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await createMember(tx, org, { role: 'admin' })
      await tx
        .update(members)
        .set({ status: 'removed', removedAt: new Date() })
        .where(eq(members.id, org.ownerMemberId))
      await run(tx)
      expect((await counts(tx, org)).rules).toBe(0)
    }))

  it('leaves an organization that already has a rule for the action exactly as it is', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const [mine] = await tx
        .insert(approvalRules)
        .values({
          organizationId: org.id,
          actionKey: OPENINGS_ACTION,
          minAmount: '1000000.00',
          appliesToAll: true,
          createdByMemberId: org.ownerMemberId,
        })
        .returning({ id: approvalRules.id })
      await run(tx)
      const after = await tx
        .select({ id: approvalRules.id, min: approvalRules.minAmount })
        .from(approvalRules)
        .where(
          and(
            eq(approvalRules.organizationId, org.id),
            eq(approvalRules.actionKey, OPENINGS_ACTION),
          ),
        )
      expect(after).toEqual([{ id: mine?.id, min: '1000000.00' }])
      expect((await counts(tx, org)).audits).toBe(0)
    }))

  it('touches no other action’s rules and no other organization’s owner role', () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx)
      const b = await createOrganization(tx)
      await seedDefaultRules(tx, a.id, a.ownerMemberId)
      const others = async () =>
        (
          await tx.execute<{ n: number }>(sql`select count(*)::int as n from approval_rules
            where organization_id in (${a.id}, ${b.id}) and action_key <> ${OPENINGS_ACTION}`)
        ).rows[0]?.n
      const before = await others()
      await run(tx)
      expect(await others()).toBe(before)
      // B's rule points at B's own Owner role, never A's.
      const crossed = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from approval_rule_step_roles sr
        join roles r on r.id = sr.role_id
        where sr.organization_id <> r.organization_id`)
      expect(crossed.rows[0]?.n).toBe(0)
      expect(shape(await rules(tx, b))).toEqual([[null, 'all', [['Owner']]]])
    }))
})

describe('sign-up', () => {
  it('gives a new organization a rule for every action that has a default, opening balances included', () =>
    withRollback(async (tx) => {
      const user = await createUser(tx)
      const org = await onboard(
        tx,
        { user, sessionId: null },
        { name: 'Vento Homes Ltd', headOfficeState: 'Lagos', financialYearStartMonth: 1 },
      )
      const all = await tx.execute<{ action_key: string }>(sql`
        select distinct action_key from approval_rules where organization_id = ${org.id}`)
      const withDefaults = APPROVAL_ACTION_KEYS.filter(
        (k) => APPROVAL_ACTIONS[k].defaults.length > 0,
      )
      expect(all.rows.map((r) => r.action_key).sort()).toEqual([...withDefaults].sort())
      expect(withDefaults).toContain(OPENINGS_ACTION)
      const loaded = await loadRules(tx, org.id, OPENINGS_ACTION)
      expect(shape(loaded)).toEqual([[null, 'all', [['Owner']]]])
    }))

  it('does not need the backfill: running it after sign-up changes nothing', () =>
    withRollback(async (tx) => {
      const user = await createUser(tx)
      const org = await onboard(
        tx,
        { user, sessionId: null },
        { name: 'Vento Homes Ltd', headOfficeState: 'Lagos', financialYearStartMonth: 1 },
      )
      const before = (await loadRules(tx, org.id, OPENINGS_ACTION)).map((r) => r.id)
      await run(tx)
      expect((await loadRules(tx, org.id, OPENINGS_ACTION)).map((r) => r.id)).toEqual(before)
    }))
})
