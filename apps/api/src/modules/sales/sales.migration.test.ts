import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import { loadRules } from '@/approvals/rules'
import type { DbOrTx } from '@/db/client'
import { auditEvents } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'

// Migrations 0046 and 0047 (plan §3). Every test database runs 0000–0047 in one transaction
// (global-setup), so 0047's enum use as text is checked on every run. The data statement is run
// here again on the state it was written for: an organization from before Sales, with no rule.

const drizzle = resolve(import.meta.dirname, '../../../drizzle')
const read = (name: string) => readFileSync(resolve(drizzle, name), 'utf8')

const idempotent = read('0047_sales_guards.sql')
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter((s) => s.includes('-- Idempotent'))

async function run(tx: DbOrTx) {
  for (const statement of idempotent) await tx.execute(sql.raw(statement))
}

describe('migrations 0046 and 0047', () => {
  it('only add: no drop, and the parcel status enum is left for 0048', () => {
    const sales = read('0046_sales.sql')
    expect(sales).not.toMatch(/\bDROP\b/i)
    expect(sales).not.toMatch(/parcel_status/)
    expect(read('0047_sales_guards.sql')).not.toMatch(/\bDROP\b/i)
  })

  it('writes the default rule Change a price list once per organization, by System', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await run(tx)
      await run(tx)
      const rules = await loadRules(tx, org.id, 'sales.price_list.approve')
      expect(
        rules.map((r) => [r.minAmount, r.entities, r.steps.map((s) => s.map((x) => x.name))]),
      ).toEqual([[null, 'all', [['Finance']]]])
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            eq(auditEvents.action, 'approval_rule.created'),
            sql`${auditEvents.metadata}->>'migration' = '0047_sales_guards'`,
          ),
        )
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({
        actorUserId: null,
        actorName: SYSTEM_ACTOR.name,
        targetLabel: 'Change a price list',
        after: { when: 'Any amount', approvedBy: 'Finance', companies: 'All companies' },
      })
    }))

  it('gives new organizations the same rule at sign-up', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await seedDefaultRules(tx, org.id, org.ownerMemberId)
      const rules = await loadRules(tx, org.id, 'sales.price_list.approve')
      expect(rules.map((r) => [r.minAmount, r.steps.map((s) => s.map((x) => x.name))])).toEqual([
        [null, [['Finance']]],
      ])
      // Already there: the migration adds nothing more.
      await run(tx)
      expect(await loadRules(tx, org.id, 'sales.price_list.approve')).toHaveLength(1)
    }))
})
