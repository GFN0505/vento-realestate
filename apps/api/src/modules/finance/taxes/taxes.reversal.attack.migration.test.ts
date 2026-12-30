import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { createOrganization as onboard } from '@/modules/onboarding/onboarding.service'
import { withRollback } from '@/test/db'
import { createOrganization, createUser } from '@/test/factories'

// Attack tests: migration 0117's default rule *Reverse a WHT remittance* (decision 0086), run from
// the file itself over an organization that lacks it, and the rule a new sign-up gets.

const T = { timeout: 120_000 }

const statement = readFileSync(
  new URL('../../../../drizzle/0117_wht_remittance_reversals_guards.sql', import.meta.url),
  'utf8',
)
  .split('--> statement-breakpoint')
  .find((s) => s.includes('WITH defaults AS MATERIALIZED'))

async function ruleOf(tx: DbOrTx, orgId: string) {
  const r = await tx.execute<{ id: string; all: boolean; min: string | null; roles: string }>(sql`
    select a.id, a.applies_to_all as all, a.min_amount as min,
      string_agg(s.position || ':' || r.key, ',' order by s.position, r.key) as roles
    from approval_rules a
    join approval_rule_steps s on s.rule_id = a.id
    join approval_rule_step_roles sr on sr.step_id = s.id
    join roles r on r.id = sr.role_id
    where a.organization_id = ${orgId} and a.action_key = 'finance.wht_remittance.reverse'
    group by a.id`)
  return r.rows
}

const DEFAULT = { all: true, min: null, roles: '1:finance,1:owner' }

describe('migration 0117’s default rule', () => {
  it('gives an existing organization one rule, once, however often it runs', T, () =>
    withRollback(async (tx) => {
      // The factory's organization has no approval rules, like one older than the action.
      const org = await createOrganization(tx)
      expect(await ruleOf(tx, org.id)).toEqual([])

      await tx.execute(sql.raw(statement ?? 'select broken'))
      await tx.execute(sql.raw(statement ?? 'select broken'))

      expect(await ruleOf(tx, org.id)).toMatchObject([DEFAULT])
      const audit = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from audit_events where organization_id = ${org.id} and action = 'approval_rule.created'`)
      expect(audit.rows[0]?.n).toBe(1)
    }),
  )

  it('is matched by what an organization signing up afterwards gets', T, () =>
    withRollback(async (tx) => {
      const user = await createUser(tx, { name: 'New Owner' })

      const org = await onboard(
        tx,
        { user, sessionId: null },
        { name: 'Later Homes Ltd', headOfficeState: 'Lagos', financialYearStartMonth: 1 },
      )

      expect(await ruleOf(tx, org.id)).toMatchObject([DEFAULT])
    }),
  )
})
