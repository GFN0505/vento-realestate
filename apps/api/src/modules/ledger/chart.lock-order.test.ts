import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { clientAs } from '@/test/router-client'
import { ledgerWorld } from './ledger.test-world'

// The chart's lock order, proved on real connections (plan §10 Lock rules): a posting holds its
// company's books row FOR SHARE and may then take the chart row FOR UPDATE (a new bank account's
// child). Archiving and switching off take the books rows first and the chart row second, so they
// wait for the posting instead of crossing it. The opposite order would deadlock here every time.

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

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
  throw new Error('the chart change never waited on the posting')
}

/** A posting's locks in `entityId`: books FOR SHARE, then (once released) the chart FOR UPDATE. */
function postingInFlight(organizationId: string, entityId: string) {
  const held = gate()
  const go = gate()
  let pid = 0
  const done = db.transaction(async (h) => {
    pid = (await h.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)).rows[0]?.pid ?? 0
    await h.execute(sql`select 1 from books_settings
      where organization_id = ${organizationId} and entity_id = ${entityId} for share`)
    held.open()
    await go.opened
    await h.execute(
      sql`select 1 from ledger_charts where organization_id = ${organizationId} for update`,
    )
  })
  return { held: held.opened, pid: () => pid, release: go.open, done }
}

async function accountId(organizationId: string, code: string): Promise<string> {
  const { rows } = await db.execute<{ id: string }>(sql`select id from ledger_accounts
    where organization_id = ${organizationId} and code = ${code}`)
  return rows[0]?.id ?? ''
}

describe('chart lock order', { timeout: 60_000 }, () => {
  it('archiving waits for a posting in any company, then goes ahead', async () => {
    const w = await db.transaction((tx) => ledgerWorld(tx))
    const chart = clientAs(db, w.org.owner, { activeOrganizationId: w.org.id }).client.accounting
      .chart
    const id = await accountId(w.org.id, '6100')
    const posting = postingInFlight(w.org.id, w.parkview.id)
    await posting.held
    const archive = chart.archive({ id, version: 1 })
    await waitUntilBlockedBy(posting.pid())
    posting.release()
    const [p, a] = await Promise.allSettled([posting.done, archive])
    expect([p.status, a.status]).toEqual(['fulfilled', 'fulfilled'])
    expect(a.status === 'fulfilled' && a.value.archived).toBe(true)
  })

  it('switching off waits for a posting in that company, then goes ahead', async () => {
    const w = await db.transaction((tx) => ledgerWorld(tx))
    const chart = clientAs(db, w.org.owner, { activeOrganizationId: w.org.id }).client.accounting
      .chart
    const id = await accountId(w.org.id, '6200')
    const posting = postingInFlight(w.org.id, w.victoria.id)
    await posting.held
    const off = chart.switch({ id, entityId: w.victoria.id, on: false })
    await waitUntilBlockedBy(posting.pid())
    posting.release()
    const [p, s] = await Promise.allSettled([posting.done, off])
    expect([p.status, s.status]).toEqual(['fulfilled', 'fulfilled'])
  })
})
