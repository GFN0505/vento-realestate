import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import { loadRules } from '@/approvals/rules'
import type { DbOrTx } from '@/db/client'
import { auditEvents, rolePermissions, roles } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createOrganization, type TestOrg } from '@/test/factories'

// Migration 0043's idempotent statements (plan §4 PR 4), run on the state they were written for:
// an organization from before slice 4 PR 4, with Finance viewing Projects but not approving in
// it, and no PO rule. Every test database runs 0000–0043 in one transaction (global-setup), so
// the new enums' use as text is checked on every run too.

const file = resolve(import.meta.dirname, '../../../drizzle/0043_purchasing_guards.sql')
const statements = readFileSync(file, 'utf8')
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter((s) => s.includes('-- Idempotent'))

async function run(tx: DbOrTx) {
  for (const statement of statements) await tx.execute(sql.raw(statement))
}

/** As before PR 4: Finance can see Projects, not approve in it. */
async function beforePr4(tx: DbOrTx, org: TestOrg): Promise<string> {
  const finance = org.roleIds.get('finance') ?? ''
  await tx
    .delete(rolePermissions)
    .where(
      and(
        eq(rolePermissions.roleId, finance),
        eq(rolePermissions.module, 'projects'),
        eq(rolePermissions.action, 'approve'),
      ),
    )
  return finance
}

const versionOf = async (tx: DbOrTx, roleId: string) =>
  (await tx.select({ version: roles.version }).from(roles).where(eq(roles.id, roleId)))[0]?.version

describe('migration 0043 at deploy', () => {
  it('gives Finance Approve in Projects once, audited by System', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const finance = await beforePr4(tx, org)
      const was = await versionOf(tx, finance)
      await run(tx)
      await run(tx)
      const actions = await tx
        .select({ action: rolePermissions.action })
        .from(rolePermissions)
        .where(and(eq(rolePermissions.roleId, finance), eq(rolePermissions.module, 'projects')))
      expect(actions.map((a) => a.action).sort()).toEqual(['approve', 'view'])
      expect(await versionOf(tx, finance)).toBe((was ?? 0) + 1)
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            eq(auditEvents.action, 'role.updated'),
            sql`${auditEvents.metadata}->>'migration' = '0043_purchasing_guards'`,
          ),
        )
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({
        actorUserId: null,
        actorName: SYSTEM_ACTOR.name,
        before: { permissions: { projects: ['view'] } },
        after: { permissions: { projects: ['view', 'approve'] } },
      })
    }))

  it('writes the two default PO rules once per organization, by System', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await run(tx)
      await run(tx)
      const rules = await loadRules(tx, org.id, 'projects.po.approve')
      expect(
        rules
          .map((r) => [r.minAmount, r.steps.map((s) => s.map((x) => x.name))])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ).toEqual([
        ['20000000.00', [['Finance'], ['Owner']]],
        ['5000000.00', [['Finance']]],
      ])
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            eq(auditEvents.action, 'approval_rule.created'),
            sql`${auditEvents.metadata}->>'migration' = '0043_purchasing_guards'`,
          ),
        )
      expect(events.map((e) => (e.after as { when?: string }).when).sort()).toEqual([
        'Over ₦20,000,000',
        'Over ₦5,000,000',
      ])
      expect(events[0]).toMatchObject({
        actorUserId: null,
        targetLabel: 'Approve a purchase order',
      })
    }))
})
