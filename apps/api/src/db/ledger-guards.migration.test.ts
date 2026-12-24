import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, rolePermissions, roles } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createCustomRole, createOrganization, type TestOrg } from '@/test/factories'

// Migration 0090's backfill (plan §3, decision 0060), run on the state it was written for: an
// organization from before Accounting existed, so no role has it. Every test database runs 0088
// (which commits the enum value mid-run) and 0090 together, the way a deploy does.

const file = resolve(import.meta.dirname, '../../drizzle/0090_ledger_guards.sql')
const backfill = readFileSync(file, 'utf8')
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .find((s) => s.startsWith('-- Idempotent (decision 0060)'))

async function run(tx: DbOrTx) {
  if (!backfill) throw new Error('0090 backfill statement not found')
  await tx.execute(sql.raw(backfill))
}

/** As before 0090: Accounting isn't granted to anyone. */
async function beforeAccounting(tx: DbOrTx, org: TestOrg) {
  await tx
    .delete(rolePermissions)
    .where(
      and(eq(rolePermissions.organizationId, org.id), eq(rolePermissions.module, 'accounting')),
    )
}

async function accountingOf(tx: DbOrTx, roleId: string) {
  const rows = await tx
    .select({ action: rolePermissions.action })
    .from(rolePermissions)
    .where(and(eq(rolePermissions.roleId, roleId), eq(rolePermissions.module, 'accounting')))
  return rows.map((r) => r.action).sort()
}

const versionOf = async (tx: DbOrTx, roleId: string) =>
  (await tx.select({ v: roles.version }).from(roles).where(eq(roles.id, roleId)))[0]?.v

const ALL = ['approve', 'create', 'delete', 'edit', 'export', 'view']

describe('migration 0090 at deploy', () => {
  it('gives Owner, Admin and Finance full Accounting, and nobody else any', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const custom = await createCustomRole(tx, org, { permissions: { finance: ['view'] } })
      await beforeAccounting(tx, org)
      const id = (key: string) => org.roleIds.get(key) ?? ''
      const versions = await Promise.all(
        ['owner', 'admin', 'finance'].map((k) => versionOf(tx, id(k))),
      )
      await run(tx)
      for (const key of ['owner', 'admin', 'finance'])
        expect(await accountingOf(tx, id(key)), key).toEqual(ALL)
      for (const key of ['viewer', 'sales', 'land_legal', 'project_manager', 'hr', 'facility']) {
        expect(await accountingOf(tx, id(key)), key).toEqual([])
      }
      expect(await accountingOf(tx, custom.id)).toEqual([])
      const after = await Promise.all(
        ['owner', 'admin', 'finance'].map((k) => versionOf(tx, id(k))),
      )
      expect(after).toEqual(versions.map((v) => (v ?? 0) + 1))
    }))

  it('records each change in the organization’s trail by System, and changes nothing a second time', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await beforeAccounting(tx, org)
      await run(tx)
      const finance = org.roleIds.get('finance') ?? ''
      const version = await versionOf(tx, finance)
      await run(tx)
      expect(await versionOf(tx, finance)).toBe(version)
      const events = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.organizationId, org.id), eq(auditEvents.action, 'role.updated')))
      expect(events).toHaveLength(3)
      const event = events.find((e) => e.targetId === finance)
      expect(event).toMatchObject({
        actorUserId: null,
        actorName: 'System',
        before: { permissions: { accounting: [] } },
        after: {
          permissions: { accounting: ['view', 'create', 'edit', 'delete', 'export', 'approve'] },
        },
      })
      expect(event?.metadata).toMatchObject({
        migration: '0090_ledger_guards',
        changes: [{ module: 'accounting', removed: [] }],
      })
    }))
})
