import { FINANCIAL_YEAR_FIXED_MESSAGE } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { organizations } from '@/db/schema'
import { uniqueSuffix } from '@/test/db'
import { createEntity, createOrganization, ledgerReady, startBooks } from '@/test/factories'
import { clientAs } from '@/test/router-client'

// Finance slice 4 owner Q1 on real connections: a books start still committing when the financial
// year is moved is waited for and seen, so the move is refused, never saved after the start.

/** Waits until some backend is blocked on a lock `holderPid` holds (10 s at most). */
async function waitUntilBlockedBy(holderPid: number) {
  for (let i = 0; i < 500; i++) {
    const { rows } = await db.execute<{ waiting: boolean }>(sql`
      select exists (
        select 1 from pg_stat_activity
        where wait_event_type = 'Lock' and ${holderPid}::int = any(pg_blocking_pids(pid))
      ) as waiting`)
    if (rows[0]?.waiting) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('nothing ever waited on the lock holder')
}

describe('the financial year racing a books start', () => {
  it('refuses the move once the start commits', { timeout: 120_000 }, async () => {
    const org = await createOrganization(db, { name: `FY Race ${uniqueSuffix()}`.slice(0, 60) })
    const victoria = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
    await ledgerReady(db, org)
    const client = clientAs(db, org.owner, { activeOrganizationId: org.id }).client
    let move: Promise<unknown> = Promise.resolve()
    await db.transaction(async (tx) => {
      await startBooks(tx, org, victoria.id, { startOn: '2026-11-30' })
      const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)
      move = client.organization.update({ financialYearStartMonth: 4 })
      move.catch(() => {})
      await waitUntilBlockedBy(rows[0]?.pid ?? 0)
    })
    await expect(move).rejects.toMatchObject({
      code: 'CONFLICT',
      message: FINANCIAL_YEAR_FIXED_MESSAGE,
    })
    const [row] = await db.select().from(organizations).where(eq(organizations.id, org.id))
    expect(row?.financialYearStartMonth).toBe(1)
  })
})
