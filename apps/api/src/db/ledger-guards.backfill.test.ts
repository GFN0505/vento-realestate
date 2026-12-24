import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, rolePermissions, roles } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createCustomRole, createOrganization, type TestOrg } from '@/test/factories'

// Migration 0090's Accounting backfill in the states a real deploy meets beyond a clean
// organization: a role that already has some Accounting, one that has all of it, two
// organizations at once, and a role that only looks like a built-in one (plan §3, decision 0060).

const file = resolve(import.meta.dirname, '../../drizzle/0090_ledger_guards.sql')
const backfill = readFileSync(file, 'utf8')
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .find((s) => s.startsWith('-- Idempotent (decision 0060)'))

const run = async (tx: DbOrTx) => {
  if (!backfill) throw new Error('0090 backfill statement not found')
  await tx.execute(sql.raw(backfill))
}

async function beforeAccounting(tx: DbOrTx, org: TestOrg) {
  await tx
    .delete(rolePermissions)
    .where(
      and(eq(rolePermissions.organizationId, org.id), eq(rolePermissions.module, 'accounting')),
    )
}

const id = (org: TestOrg, key: string) => org.roleIds.get(key) ?? ''

async function actionsOf(tx: DbOrTx, roleId: string) {
  const rows = await tx
    .select({ action: rolePermissions.action })
    .from(rolePermissions)
    .where(and(eq(rolePermissions.roleId, roleId), eq(rolePermissions.module, 'accounting')))
  return rows.map((r) => r.action).sort()
}

const roleRow = async (tx: DbOrTx, roleId: string) =>
  (await tx.select().from(roles).where(eq(roles.id, roleId)))[0]

const trail = (tx: DbOrTx, orgId: string) =>
  tx
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, orgId), eq(auditEvents.action, 'role.updated')))

const grant = (tx: DbOrTx, org: TestOrg, key: string, actions: string[]) =>
  tx.insert(rolePermissions).values(
    actions.map((action) => ({
      organizationId: org.id,
      roleId: id(org, key),
      module: 'accounting' as const,
      action: action as 'view',
    })),
  )

describe('migration 0090 backfill, beyond a clean organization', () => {
  it('adds only what a role lacks, and records its trail with what it had', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await beforeAccounting(tx, org)
      await grant(tx, org, 'finance', ['view'])
      await run(tx)
      expect(await actionsOf(tx, id(org, 'finance'))).toEqual([
        'approve',
        'create',
        'delete',
        'edit',
        'export',
        'view',
      ])
      const event = (await trail(tx, org.id)).find((e) => e.targetId === id(org, 'finance'))
      expect(event).toMatchObject({
        before: { permissions: { accounting: ['view'] } },
        after: {
          permissions: { accounting: ['view', 'create', 'edit', 'delete', 'export', 'approve'] },
        },
        metadata: {
          changes: [
            { module: 'accounting', added: ['create', 'edit', 'delete', 'export', 'approve'] },
          ],
        },
      })
    }))

  it('leaves a role that already has all of Accounting alone: no version bump, no event', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await beforeAccounting(tx, org)
      await grant(tx, org, 'admin', ['view', 'create', 'edit', 'delete', 'export', 'approve'])
      const before = (await roleRow(tx, id(org, 'admin')))?.version
      await run(tx)
      expect((await roleRow(tx, id(org, 'admin')))?.version).toBe(before)
      const events = await trail(tx, org.id)
      expect(events.map((e) => e.targetId).sort()).toEqual(
        [id(org, 'owner'), id(org, 'finance')].sort(),
      )
    }))

  it('writes each organization’s events to its own trail, once per built-in role', () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx, { name: 'First Developer Ltd' })
      const b = await createOrganization(tx, { name: 'Second Developer Ltd' })
      await beforeAccounting(tx, a)
      await beforeAccounting(tx, b)
      await run(tx)
      for (const org of [a, b]) {
        const events = await trail(tx, org.id)
        expect(events).toHaveLength(3)
        const roleIds = [id(org, 'owner'), id(org, 'admin'), id(org, 'finance')]
        expect(events.map((e) => e.targetId).sort()).toEqual(roleIds.sort())
      }
    }))

  it('names the role and its new version in each event', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await beforeAccounting(tx, org)
      await run(tx)
      for (const key of ['owner', 'admin', 'finance']) {
        const role = await roleRow(tx, id(org, key))
        const event = (await trail(tx, org.id)).find((e) => e.targetId === id(org, key))
        expect(event?.targetLabel, key).toBe(role?.name)
        expect(event?.metadata, key).toMatchObject({ version: role?.version })
      }
    }))

  it('keeps the three roles on two-step sign-in, which Accounting above View needs', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await beforeAccounting(tx, org)
      await run(tx)
      for (const key of ['owner', 'admin', 'finance'])
        expect((await roleRow(tx, id(org, key)))?.requiresTwoStep, key).toBe(true)
    }))

  it('gives nothing to a custom role, even one with Finance rights', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const custom = await createCustomRole(tx, org, {
        name: 'Finance assistants',
        permissions: { finance: ['view', 'create'] },
      })
      await beforeAccounting(tx, org)
      await run(tx)
      expect(await actionsOf(tx, custom.id)).toEqual([])
      expect((await trail(tx, org.id)).some((e) => e.targetId === custom.id)).toBe(false)
    }))
})
