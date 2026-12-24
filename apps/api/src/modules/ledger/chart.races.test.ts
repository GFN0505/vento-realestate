import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { type DbOrTx, db } from '@/db/client'
import { auditEvents, ledgerAccounts } from '@/db/schema'
import { createEntity, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { cr, dr, ledgerWorld, writeEntry } from './ledger.test-world'

// The chart on real connections (Finance slice 2 plan §10 Lock rules): changes racing postings,
// racing each other and racing a company's setup all end, never in a deadlock, and always in a
// chart where nothing posted sits on an archived or switched-off account.

const T = { timeout: 120_000 }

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
  throw new Error('nothing ever waited on the lock holder')
}

type World = Awaited<ReturnType<typeof committedWorld>>

async function committedWorld() {
  const w = await db.transaction((tx) => ledgerWorld(tx))
  const client = clientAs(db, w.org.owner, { activeOrganizationId: w.org.id }).client
  const accountId = async (code: string) => {
    const { rows } = await db.execute<{ id: string }>(sql`select id from ledger_accounts
      where organization_id = ${w.org.id} and code = ${code}`)
    return rows[0]?.id ?? ''
  }
  return { ...w, chart: client.accounting.chart, accountId }
}

/** The database's own words, under the query error that wraps them. */
const causeOf = (r: PromiseSettledResult<unknown>) =>
  r.status === 'rejected'
    ? String((r.reason as { cause?: { message?: string } }).cause?.message)
    : ''

const lineCount = async (w: World, accountId: string) =>
  (
    await db.execute<{ n: number }>(sql`select count(*)::int as n from journal_lines
      where organization_id = ${w.org.id} and account_id = ${accountId}`)
  ).rows[0]?.n

/** A posting in Victoria Gardens: books FOR SHARE first, its lines written once released. */
function postingInFlight(w: World, debitId: string, creditId: string) {
  const held = gate()
  const go = gate()
  let pid = 0
  const done = db.transaction(async (h) => {
    pid = (await h.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)).rows[0]?.pid ?? 0
    await h.execute(sql`select 1 from books_settings
      where organization_id = ${w.org.id} and entity_id = ${w.victoria.id} for share`)
    held.open()
    await go.opened
    await writeEntry(h, w.org, {
      entityId: w.victoria.id,
      lines: [dr(debitId, '750.00'), cr(creditId, '750.00')],
    })
  })
  return { held: held.opened, pid: () => pid, release: go.open, done }
}

/** A posting that starts only once `pidToWaitFor` holds the books, so it queues behind it. */
function postingBehind(w: World, debitId: string, creditId: string) {
  return db.transaction(async (h) => {
    await h.execute(sql`select 1 from books_settings
      where organization_id = ${w.org.id} and entity_id = ${w.victoria.id} for share`)
    await writeEntry(h, w.org, {
      entityId: w.victoria.id,
      lines: [dr(debitId, '750.00'), cr(creditId, '750.00')],
    })
  })
}

/** A chart change kept open in its own transaction, so its locks stay until `release`. */
function changeInFlight(w: World, run: (c: DbOrTx) => Promise<unknown>) {
  const held = gate()
  const go = gate()
  let pid = 0
  const done = db.transaction(async (h) => {
    pid = (await h.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)).rows[0]?.pid ?? 0
    await run(h)
    held.open()
    await go.opened
  })
  return { held: held.opened, pid: () => pid, release: go.open, done, org: w.org.id }
}

const asOwner = (w: World, h: DbOrTx) =>
  clientAs(h, w.org.owner, { activeOrganizationId: w.org.id }).client.accounting.chart

describe('a change racing a posting', T, () => {
  it('refuses archiving, once the posting in flight lands on the account', async () => {
    const w = await committedWorld()
    const [marketing, prep] = [await w.accountId('6100'), await w.accountId('1240')]
    const posting = postingInFlight(w, marketing, prep)
    await posting.held
    const archive = w.chart.archive({ id: marketing, version: 1 })
    await waitUntilBlockedBy(posting.pid())
    posting.release()
    const [p, a] = await Promise.allSettled([posting.done, archive])
    expect(p.status).toBe('fulfilled')
    expect(a).toMatchObject({
      status: 'rejected',
      reason: { code: 'CONFLICT', data: { reason: 'has_balance' } },
    })
    const [stored] = await db
      .select({ archivedAt: ledgerAccounts.archivedAt })
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.id, marketing))
    expect(stored?.archivedAt).toBeNull()
  })

  it('keeps a posting from landing on an account archived first', async () => {
    const w = await committedWorld()
    const [marketing, prep] = [await w.accountId('6100'), await w.accountId('1240')]
    const archiving = changeInFlight(w, (h) => asOwner(w, h).archive({ id: marketing, version: 1 }))
    await archiving.held
    const posting = postingBehind(w, marketing, prep)
    await waitUntilBlockedBy(archiving.pid())
    archiving.release()
    const [a, p] = await Promise.allSettled([archiving.done, posting])
    expect(a.status).toBe('fulfilled')
    expect(p).toMatchObject({ status: 'rejected' })
    expect(causeOf(p)).toContain('an archived account takes no lines')
    expect(await lineCount(w, marketing)).toBe(0)
  })

  it('refuses switching off, once the posting in flight lands on the account there', async () => {
    const w = await committedWorld()
    const [marketing, prep] = [await w.accountId('6100'), await w.accountId('1240')]
    const posting = postingInFlight(w, marketing, prep)
    await posting.held
    const off = w.chart.switch({ id: marketing, entityId: w.victoria.id, on: false })
    await waitUntilBlockedBy(posting.pid())
    posting.release()
    const [p, s] = await Promise.allSettled([posting.done, off])
    expect(p.status).toBe('fulfilled')
    expect(s).toMatchObject({
      status: 'rejected',
      reason: { code: 'CONFLICT', data: { reason: 'has_balance' } },
    })
  })

  it('keeps a posting from landing on an account switched off first', async () => {
    const w = await committedWorld()
    const [marketing, prep] = [await w.accountId('6100'), await w.accountId('1240')]
    const switching = changeInFlight(w, (h) =>
      asOwner(w, h).switch({ id: marketing, entityId: w.victoria.id, on: false }),
    )
    await switching.held
    const posting = postingBehind(w, marketing, prep)
    await waitUntilBlockedBy(switching.pid())
    switching.release()
    const [s, p] = await Promise.allSettled([switching.done, posting])
    expect(s.status).toBe('fulfilled')
    expect(p).toMatchObject({ status: 'rejected' })
    expect(causeOf(p)).toContain('this account is switched off in this company')
    expect(await lineCount(w, marketing)).toBe(0)
  })

  it('lets switching off in one company go ahead beside a posting in another', async () => {
    const w = await committedWorld()
    const [marketing, prep] = [await w.accountId('6100'), await w.accountId('1240')]
    const posting = postingInFlight(w, marketing, prep)
    await posting.held
    const off = await w.chart.switch({ id: marketing, entityId: w.parkview.id, on: false })
    posting.release()
    await posting.done
    expect(off.off).toEqual([w.parkview.id])
  })
})

describe('changes racing each other', T, () => {
  it('archives once for two archives with the same version, both answered with the row', async () => {
    const w = await committedWorld()
    const id = await w.accountId('1240')
    const results = await Promise.allSettled([
      w.chart.archive({ id, version: 1 }),
      w.chart.archive({ id, version: 1 }),
    ])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    for (const r of results) {
      expect(r).toMatchObject({ value: { archived: true, version: 2 } })
    }
    const events = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(and(eq(auditEvents.targetId, id), eq(auditEvents.action, 'finance.account.archived')))
    expect(events).toHaveLength(1)
  })

  it('lets one of a rename and an archive from the same version win', async () => {
    const w = await committedWorld()
    const id = await w.accountId('1240')
    const results = await Promise.allSettled([
      w.chart.rename({ id, name: 'Prepaid rent', version: 1 }),
      w.chart.archive({ id, version: 1 }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect((await w.chart.list({ show: 'all', q: '1240' })).items[0]?.version).toBe(2)
  })

  it('takes one of two creates for the same code and says the other is taken', async () => {
    const w = await committedWorld()
    const input = {
      code: '6150',
      name: 'Site insurance',
      class: 'expense',
      subtype: 'operating_expense',
    } as const
    const results = await Promise.allSettled([
      w.chart.create(input),
      w.chart.create({ ...input, name: 'Insurance' }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'CONFLICT', data: { reason: 'code_taken' } },
    })
    expect((await w.chart.list({ q: '6150' })).total).toBe(1)
  })

  it('ends a mixed burst of every change and read without a deadlock', async () => {
    const w = await committedWorld()
    const ids = await Promise.all(['6100', '6200', '6300', '1240', '2200'].map(w.accountId))
    const [marketing, fees, rent, prep, held] = ids
    const settled = await Promise.allSettled([
      w.chart.archive({ id: marketing ?? '', version: 1 }),
      w.chart.switch({ id: fees ?? '', entityId: w.parkview.id, on: false }),
      w.chart.switch({ id: fees ?? '', entityId: w.victoria.id, on: false }),
      w.chart.rename({ id: rent ?? '', name: 'Site rent', version: 1 }),
      w.chart.archive({ id: prep ?? '', version: 1 }),
      w.chart.archive({ id: held ?? '', version: 1 }),
      w.chart.create({
        code: '6150',
        name: 'Site insurance',
        class: 'expense',
        subtype: 'operating_expense',
      }),
      w.chart.list({}),
      w.chart.list({ show: 'all' }),
    ])
    const refused = settled.filter((r) => r.status === 'rejected')
    expect(refused).toHaveLength(1)
    expect(refused[0]).toMatchObject({ reason: { data: { reason: 'role_account' } } })
  })
})

describe('the first read and a company’s setup', T, () => {
  it('sets the chart up once for two first reads at the same moment', async () => {
    const fresh = await db.transaction(async (tx) => {
      const o = await createOrganization(tx)
      await createEntity(tx, o, { name: 'Victoria Gardens Dev. Ltd' })
      return o
    })
    const c = clientAs(db, fresh.owner, { activeOrganizationId: fresh.id }).client.accounting.chart
    const pages = await Promise.all([c.list({}), c.list({}), c.list({})])
    expect(pages.filter((p) => p.setUpNow)).toHaveLength(1)
    expect(new Set(pages.map((p) => p.total)).size).toBe(1)
    const events = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, fresh.id),
          eq(auditEvents.action, 'finance.chart.created'),
        ),
      )
    expect(events).toHaveLength(1)
    const dup = await db.execute<{ n: number }>(sql`select count(*)::int as n from (
      select code from ledger_accounts where organization_id = ${fresh.id}
      group by code having count(*) > 1) d`)
    expect(dup.rows[0]?.n).toBe(0)
  })

  it('switches a new account on in a company added while the account is created', async () => {
    const w = await committedWorld()
    await w.chart.list({})
    for (const n of [1, 2, 3]) {
      const later = await db.transaction((tx) => createEntity(tx, w.org, { name: `Late ${n} Ltd` }))
      const code = `610${n}`
      const [made] = await Promise.all([
        w.chart.create({
          code,
          name: `Late cost ${n}`,
          class: 'expense',
          subtype: 'operating_expense',
        }),
        w.chart.list({}),
      ])
      const page = await w.chart.list({ q: code })
      expect(page.items[0]?.id).toBe(made.id)
      const { rows } = await db.execute<{ on: boolean }>(sql`
        select switched_off_at is null as on from ledger_account_companies
        where organization_id = ${w.org.id} and account_id = ${made.id} and entity_id = ${later.id}`)
      expect(rows[0]?.on).toBe(true)
    }
  })

  it('leaves no company without every ordinary account after a burst of creates and reads', async () => {
    const w = await committedWorld()
    const late = await db.transaction((tx) => createEntity(tx, w.org, { name: 'Zenith Land Ltd' }))
    await Promise.all(
      ['6151', '6152', '6153'].map((code) =>
        w.chart.create({
          code,
          name: `Cost ${code}`,
          class: 'expense',
          subtype: 'operating_expense',
        }),
      ),
    )
    await w.chart.list({})
    const missing = await db.execute<{ code: string }>(sql`
      select a.code from ledger_accounts a
      where a.organization_id = ${w.org.id} and a.collection_account_id is null
        and a.archived_at is null
        and not exists (select 1 from ledger_account_companies c
          where c.organization_id = a.organization_id and c.account_id = a.id
            and c.entity_id = ${late.id})`)
    expect(missing.rows).toEqual([])
  })
})
