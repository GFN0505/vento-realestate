import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db as pool } from '@/db/client'
import { uniqueEmail } from '@/test/db'
import { createEntity, createOrganization, createSuperAdmin, type TestUser } from '@/test/factories'
import type { PlatformActor } from '../platform-audit'
import { PlatformError } from '../platform-error'
import { newestSwitch, setCompany, setSwitch, startsOn } from './paystack-switches'

// Two staff changing the same Paystack control at the same moment, on two connections, committed
// (three ways to get paid, plan §9a "two staff at once"; B6). Either may win; exactly one change
// lands and the other is refused as stale or already done, never a second row. The everyone race
// runs on the `vento` chain, which nothing reads yet, so suites running beside it never see all
// Paystack turned off. Append-only rows stay (the tables refuse removal).

const actor = (user: TestUser): PlatformActor => ({
  userId: user.id,
  name: user.name,
  channel: 'console',
  operator: 'console · test',
})

function outcome(results: PromiseSettledResult<unknown>[]) {
  return {
    done: results.filter((r) => r.status === 'fulfilled').length,
    refused: results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : [])),
  }
}

describe('two staff at once', () => {
  it('stopping the same company: one stop, the other refused', async () => {
    const ada = await createSuperAdmin(pool, { email: uniqueEmail('ada.ps') })
    const tunde = await createSuperAdmin(pool, {
      name: 'Tunde Bello',
      email: uniqueEmail('tunde.ps'),
    })
    const org = await createOrganization(pool)
    const company = await createEntity(pool, org)
    const input = (reason: string) => ({
      organizationId: org.id,
      entityId: company.id,
      customerMessage: 'Card payments are off for now.',
      reason,
      expected: { stopId: null },
    })
    const results = await Promise.allSettled([
      setCompany(pool, actor(ada), input('Race check A'), true),
      setCompany(pool, actor(tunde), input('Race check B'), true),
    ])
    const { done, refused } = outcome(results)
    expect(done).toBe(1)
    expect(refused).toHaveLength(1)
    expect(refused[0]).toBeInstanceOf(PlatformError)
    const rows = await pool.execute<{ reason: string }>(sql`select reason
      from paystack_company_stops where organization_id = ${org.id} and cleared_at is null`)
    expect(rows.rows).toHaveLength(1)
    expect(['Race check A', 'Race check B']).toContain(rows.rows[0]?.reason)
  })

  it('flipping an everyone switch from the same preview: one row follows, the other is stale', async () => {
    const ada = await createSuperAdmin(pool, { email: uniqueEmail('ada.sw') })
    const tunde = await createSuperAdmin(pool, {
      name: 'Tunde Bello',
      email: uniqueEmail('tunde.sw'),
    })
    const current = await newestSwitch(pool, 'vento')
    const isOn = !(current?.isOn ?? startsOn('vento'))
    const input = (reason: string) => ({
      scope: 'vento' as const,
      isOn,
      reason,
      ...(!isOn && { customerMessage: "Vento's Paystack is off for now." }),
      expected: { switchId: current?.id ?? null },
    })
    const results = await Promise.allSettled([
      setSwitch(pool, actor(ada), input('Race check A')),
      setSwitch(pool, actor(tunde), input('Race check B')),
    ])
    const { done, refused } = outcome(results)
    expect(done).toBe(1)
    expect(refused).toEqual([expect.objectContaining({ kind: 'stale' })])
    const after = await newestSwitch(pool, 'vento')
    expect(after?.isOn).toBe(isOn)
    const following = await pool.execute(sql`select 1 from paystack_switches
      where scope = 'vento' and previous_id is not distinct from ${current?.id ?? null}`)
    expect(following.rows).toHaveLength(1)
  })
})
