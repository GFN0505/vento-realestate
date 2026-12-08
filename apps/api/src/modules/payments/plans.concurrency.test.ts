import { and, eq, isNull } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { paymentPlanTemplates } from '@/db/schema'
import { uniqueSuffix } from '@/test/db'
import { createOrganization, createPlanTemplate } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { ensureStarterTemplates } from './plans.service'

// Real commits on separate pool connections (plan §2): every template write takes the
// `plan-templates:<org>` lock first, so the live limit, the live-name rule and the one default
// hold when two owners save at once.

const RACES = { timeout: 30_000 }

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

async function freshOrg() {
  const org = await createOrganization(db, { name: `Race plans ${uniqueSuffix()}`.slice(0, 80) })
  await db.transaction((tx) => ensureStarterTemplates(tx, org.id))
  const client = () => clientAs(db, org.owner, { activeOrganizationId: org.id }).client
  return { org, client }
}

const live = (organizationId: string) =>
  db
    .select()
    .from(paymentPlanTemplates)
    .where(
      and(
        eq(paymentPlanTemplates.organizationId, organizationId),
        isNull(paymentPlanTemplates.retiredAt),
      ),
    )

describe('plan template writes under concurrent requests', RACES, () => {
  it('leaves exactly one default when two are set at once', async () => {
    const { org, client } = await freshOrg()
    const rows = await live(org.id)
    const pick = (name: string) => rows.find((r) => r.name === name)?.id ?? ''
    const results = await Promise.allSettled([
      client().sales.planTemplates.setDefault({ id: pick('24 months') }),
      client().sales.planTemplates.setDefault({ id: pick('6 months') }),
    ])
    expect(results.map(outcome)).toEqual(['ok', 'ok'])
    expect((await live(org.id)).filter((r) => r.isDefault)).toHaveLength(1)
  })

  it('takes one of two plans with the same name', async () => {
    const { org, client } = await freshOrg()
    const make = () =>
      client().sales.planTemplates.create({
        name: '36 months',
        depositMinPercent: '25',
        maxMonths: 36,
      })
    const results = await Promise.allSettled([make(), make()])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:name_taken', 'ok'])
    expect((await live(org.id)).filter((r) => r.name === '36 months')).toHaveLength(1)
  })

  it('never passes 20 live plans when two take the last place', async () => {
    const { org, client } = await freshOrg()
    for (let i = 0; i < 15; i++) await createPlanTemplate(db, org, { name: `Plan ${i}` })
    const make = (name: string) =>
      client().sales.planTemplates.create({ name, depositMinPercent: '25', maxMonths: 36 })
    const results = await Promise.allSettled([make('Plan A'), make('Plan B')])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:too_many_templates', 'ok'])
    expect(await live(org.id)).toHaveLength(20)
  })
})
