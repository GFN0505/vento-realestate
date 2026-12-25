import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, rolePermissions, roles } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createCustomRole, createOrganization, type TestOrg } from '@/test/factories'

// Migration 0094's AI View backfill (plan ask-brick-1 §3, decision 0070) in the states a deploy
// meets: organizations created before Ask, a role that already has it, two organizations at once,
// and custom roles. Run on organizations made today with the AI rows taken away first.

const file = resolve(import.meta.dirname, '../../drizzle/0094_ask_guards.sql')
const backfill = readFileSync(file, 'utf8')
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .find((s) => s.startsWith('-- Idempotent (decision 0070)'))

const run = async (tx: DbOrTx) => {
  if (!backfill) throw new Error('0094 backfill statement not found')
  await tx.execute(sql.raw(backfill))
}

const ASKING = ['owner', 'admin', 'project_manager', 'finance']
const id = (org: TestOrg, key: string) => org.roleIds.get(key) ?? ''

async function beforeAsk(tx: DbOrTx, org: TestOrg) {
  await tx
    .delete(rolePermissions)
    .where(and(eq(rolePermissions.organizationId, org.id), eq(rolePermissions.module, 'ai')))
}

async function aiOf(tx: DbOrTx, roleId: string) {
  const rows = await tx
    .select({ action: rolePermissions.action })
    .from(rolePermissions)
    .where(and(eq(rolePermissions.roleId, roleId), eq(rolePermissions.module, 'ai')))
  return rows.map((r) => r.action)
}

const versionOf = async (tx: DbOrTx, roleId: string) =>
  (await tx.select({ version: roles.version }).from(roles).where(eq(roles.id, roleId)))[0]?.version

const trail = (tx: DbOrTx, orgId: string) =>
  tx
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, orgId), eq(auditEvents.action, 'role.updated')))

describe('migration 0094: AI View for the built-in roles that ask', () => {
  it('gives Owner, Admin, Project manager and Finance View, and no one else anything', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await beforeAsk(tx, org)
      await run(tx)
      for (const [key, roleId] of org.roleIds) {
        expect(await aiOf(tx, roleId), key).toEqual(ASKING.includes(key) ? ['view'] : [])
      }
    }))

  it('bumps each changed role’s version and records it by System, before and after', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await beforeAsk(tx, org)
      const before = await versionOf(tx, id(org, 'project_manager'))
      await run(tx)
      const after = await versionOf(tx, id(org, 'project_manager'))
      expect(after).toBe((before ?? 0) + 1)
      const event = (await trail(tx, org.id)).find((e) => e.targetId === id(org, 'project_manager'))
      expect(event).toMatchObject({
        actorUserId: null,
        actorName: 'System',
        targetType: 'role',
        targetLabel: 'Project manager',
        before: { permissions: { ai: [] } },
        after: { permissions: { ai: ['view'] } },
        metadata: {
          version: after,
          changes: [{ module: 'ai', added: ['view'], removed: [] }],
          migration: '0094_ask_guards',
        },
      })
    }))

  it('leaves a role that already has AI View alone: no version bump, no event', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      // A new organization already has it from DEFAULT_ROLES: running again changes nothing.
      const before = await versionOf(tx, id(org, 'admin'))
      await run(tx)
      expect(await versionOf(tx, id(org, 'admin'))).toBe(before)
      expect(await trail(tx, org.id)).toEqual([])
    }))

  it('writes each organization’s events to its own trail, once per role that asks', () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx, { name: 'First Developer Ltd' })
      const b = await createOrganization(tx, { name: 'Second Developer Ltd' })
      await beforeAsk(tx, a)
      await beforeAsk(tx, b)
      await run(tx)
      for (const org of [a, b]) {
        const events = await trail(tx, org.id)
        expect(events.map((e) => e.targetId).sort()).toEqual(ASKING.map((k) => id(org, k)).sort())
      }
    }))

  it('gives nothing to a custom role, even one copied from Finance', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const custom = await createCustomRole(tx, org, {
        name: 'Finance assistants',
        permissions: { finance: ['view'] },
      })
      await beforeAsk(tx, org)
      await run(tx)
      expect(await aiOf(tx, custom.id)).toEqual([])
      expect((await trail(tx, org.id)).some((e) => e.targetId === custom.id)).toBe(false)
    }))
})
