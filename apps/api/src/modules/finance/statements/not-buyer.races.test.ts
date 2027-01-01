import { randomUUID } from 'node:crypto'
import { addDays, sendDraftInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { resolveWorld } from '@/modules/finance/paystack/money/resolve.test-world'
import { approve } from '@/modules/ledger/manual/manual.test-world'
import { sendDraft } from '@/modules/ledger/manual/send'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor, type TestUser } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { clientAs } from '@/test/router-client'
import { statementsWorld } from './statements.test-world'

// Finance slice 14 PR 2 (plan §9 "Races and lock order"), on committed data and real
// connections: a clearing journal approved while slice 13's Match and issue receipt takes the
// same Paystack row, or while Find buyer → Match takes the same statement line; Record bank item
// against Match on one line. One wins each time, nothing posts twice, and no deadlock (40P01).
// Plus the bank item's DB time (plan §5: 80 ms), asserted with PERF=1 as the other perf suites.

const T = { timeout: 120_000 }
const PERF = process.env.PERF === '1'

const apiOf = (orgId: string, user: TestUser) =>
  clientAs(db, user, { activeOrganizationId: orgId }).client

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const accountOf = async (tx: Tx, orgId: string, code: string) => {
  const r = await tx.execute<{ id: string }>(
    sql`select id from ledger_accounts where organization_id = ${orgId} and code = ${code}`,
  )
  const id = r.rows[0]?.id
  if (!id) throw new Error(`no account ${code}`)
  return id
}

const clearing = (
  entityId: string,
  clears: { kind: 'unmatched' | 'statement_line'; id: string },
  accountId: string,
  amount: string,
) =>
  sendDraftInput.parse({
    clientKey: randomUUID(),
    entityId,
    entryOn: TODAY,
    description: 'Not buyer money',
    clears,
    lines: [{ accountId, side: 'credit', amount }],
    note: 'Refund from a supplier',
  })

const deadlocked = (results: PromiseSettledResult<unknown>[]) =>
  results.some(
    (r) => r.status === 'rejected' && /deadlock/i.test(String((r.reason as Error).message)),
  )

describe('a clearing journal approved against a match', T, () => {
  it("on a Paystack row: slice 13's match or the journal, never both", async () => {
    const { w, q, requestId } = await db.transaction(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('150000.00')
      const make = await contextFor(tx, w.tunde.user, w.org)
      const other = await accountOf(tx, w.org.id, '6900')
      const sent = await sendDraft(
        make,
        clearing(w.victoria.id, { kind: 'unmatched', id: q.id }, other, '150000.00'),
      )
      return { w, q, requestId: sent.draft.waiting?.requestId ?? '' }
    })
    const checker = await contextFor(db, w.aisha.user, w.org)
    const paystack = apiOf(w.org.id, w.tunde.user).paystack
    const p = await paystack.matchPreview({ id: q.id, subscriptionId: w.adaezeSale })
    const results = await Promise.allSettled([
      approve(checker, requestId),
      paystack.resolveUnmatched({
        id: q.id,
        subscriptionId: w.adaezeSale,
        expectedAllocation: p.digest,
      }),
    ])
    expect(deadlocked(results)).toBe(false)
    const row = await db.execute<{ status: string }>(
      sql`select status::text from unmatched_money where id = ${q.id}`,
    )
    const status = row.rows[0]?.status
    expect(['cleared', 'resolved']).toContain(status)
    // Suspense drawn once: nil either way.
    const b = await db.execute<{ b: string }>(sql`
      select coalesce(sum(l.debit - l.credit), 0)::numeric(14, 2)::text as b from journal_lines l
      join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
      where l.organization_id = ${w.org.id} and a.code = '2290'`)
    expect(b.rows[0]?.b).toBe('0.00')
  })

  it('on a statement line: Match or the journal, and a bank item against Match', async () => {
    const s = await db.transaction(async (tx) => {
      const w = await statementsWorld(tx)
      await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
      const id = await w.importLines(
        [
          { narration: 'NIP TRF ONE', credit: '1,000.00' },
          { narration: 'CREDIT INTEREST', credit: '2,000.00' },
        ],
        { closing: '3000.00' },
      )
      const [first, second] = await w.lines(id)
      if (!first || !second) throw new Error('two lines')
      const make = await contextFor(tx, w.tunde.user, w.org)
      const other = await accountOf(tx, w.org.id, '6900')
      const sent = await sendDraft(
        make,
        clearing(w.victoria.id, { kind: 'statement_line', id: first.id }, other, '1000.00'),
      )
      return { w, id, first, second, requestId: sent.draft.waiting?.requestId ?? '' }
    })
    const checker = await contextFor(db, s.w.aisha.user, s.w.org)
    const statements = apiOf(s.w.org.id, s.w.tunde.user).statements
    const p = await statements.matchPreview({ lineId: s.first.id, subscriptionId: s.w.sale })
    const one = await Promise.allSettled([
      approve(checker, s.requestId),
      statements.matchLine({
        lineId: s.first.id,
        subscriptionId: s.w.sale,
        expectedAllocation: p.digest,
      }),
    ])
    expect(deadlocked(one)).toBe(false)
    const q = await db.execute<{ match: string | null }>(
      sql`select match::text from bank_statement_lines where id = ${s.first.id}`,
    )
    expect(['journal', 'receipt_recorded']).toContain(q.rows[0]?.match)

    const p2 = await statements.matchPreview({ lineId: s.second.id, subscriptionId: s.w.sale })
    const two = await Promise.allSettled([
      apiOf(s.w.org.id, s.w.aisha.user).statements.bankItem({
        lineId: s.second.id,
        kind: 'interest_received',
      }),
      statements.matchLine({
        lineId: s.second.id,
        subscriptionId: s.w.sale,
        expectedAllocation: p2.digest,
      }),
    ])
    expect(deadlocked(two)).toBe(false)
    expect(two.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    // Either may win. A bank item posts one entry keyed to the line; a Match posts the receipt's
    // entry, keyed to the receipt, so none is keyed to the line.
    const itemWon = two[0].status === 'fulfilled'
    const after = await db.execute<{ match: string | null }>(
      sql`select match::text from bank_statement_lines where id = ${s.second.id}`,
    )
    expect(after.rows[0]?.match).toBe(itemWon ? 'bank_item' : 'receipt_recorded')
    const entries = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from journal_entries
      where organization_id = ${s.w.org.id} and source_id = ${s.second.id}`)
    expect(entries.rows[0]?.n).toBe(itemWon ? 1 : 0)
  })
})

describe('two writers on one line', T, () => {
  const charges = async (narrations: string[]) =>
    db.transaction(async (tx) => {
      const w = await statementsWorld(tx)
      await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
      const id = await w.importLines(
        narrations.map((narration) => ({ narration, debit: '50.00' })),
        { closing: `-${narrations.length * 50}.00` },
      )
      const other = await accountOf(tx, w.org.id, '6900')
      return { w, id, other, lines: await w.lines(id) }
    })

  const journalFor = (entityId: string, id: string, accountId: string) =>
    sendDraftInput.parse({
      ...clearing(entityId, { kind: 'statement_line', id }, accountId, '50.00'),
      lines: [{ accountId, side: 'debit', amount: '50.00' }],
    })

  it('two bank items with different templates: one entry', async () => {
    const s = await charges(['SMS A'])
    const lineId = s.lines[0]?.id ?? ''
    const results = await Promise.allSettled([
      apiOf(s.w.org.id, s.w.tunde.user).statements.bankItem({ lineId, kind: 'bank_charges' }),
      apiOf(s.w.org.id, s.w.aisha.user).statements.bankItem({ lineId, kind: 'wht_deducted' }),
    ])
    expect(deadlocked(results)).toBe(false)
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const n = await db.execute<{ n: number }>(sql`select count(*)::int as n from journal_entries
      where organization_id = ${s.w.org.id} and source_id = ${lineId}`)
    expect(n.rows[0]?.n).toBe(1)
  })

  it('two clearing drafts sent at once: one waits, the other is refused', async () => {
    const s = await charges(['SMS B'])
    const lineId = s.lines[0]?.id ?? ''
    const a = await contextFor(db, s.w.tunde.user, s.w.org)
    const b = await contextFor(db, s.w.aisha.user, s.w.org)
    const results = await Promise.allSettled([
      sendDraft(a, journalFor(s.w.victoria.id, lineId, s.other)),
      sendDraft(b, journalFor(s.w.victoria.id, lineId, s.other)),
    ])
    expect(deadlocked(results)).toBe(false)
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const refused = results.find((r) => r.status === 'rejected')
    expect(refused).toMatchObject({ reason: { code: 'CONFLICT' } })
  })

  it('a bank item against the approval of a journal for the same line: journal only', async () => {
    const s = await charges(['SMS C'])
    const lineId = s.lines[0]?.id ?? ''
    const make = await contextFor(db, s.w.tunde.user, s.w.org)
    const sent = await sendDraft(make, journalFor(s.w.victoria.id, lineId, s.other))
    const checker = await contextFor(db, s.w.aisha.user, s.w.org)
    const results = await Promise.allSettled([
      approve(checker, sent.draft.waiting?.requestId ?? ''),
      apiOf(s.w.org.id, s.w.tunde.user).statements.bankItem({ lineId, kind: 'bank_charges' }),
    ])
    expect(deadlocked(results)).toBe(false)
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    const line = await db.execute<{ match: string }>(
      sql`select match::text from bank_statement_lines where id = ${lineId}`,
    )
    expect(line.rows[0]?.match).toBe('journal')
  })

  it('Undo import against a new clearing draft: one wins, no deadlock', async () => {
    const s = await charges(['SMS D'])
    const lineId = s.lines[0]?.id ?? ''
    const make = await contextFor(db, s.w.tunde.user, s.w.org)
    const results = await Promise.allSettled([
      sendDraft(make, journalFor(s.w.victoria.id, lineId, s.other)),
      apiOf(s.w.org.id, s.w.aisha.user).statements.undo({ statementId: s.id }),
    ])
    expect(deadlocked(results)).toBe(false)
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })
})

describe('Record bank item against a month lock', T, () => {
  it('waits for the lock and posts on the first open day after it', async () => {
    const lockedThrough = addDays(`${TODAY.slice(0, 7)}-01`, -1)
    const on = addDays(lockedThrough, -2)
    const { w, lineId } = await db.transaction(async (tx) => {
      const w = await statementsWorld(tx, { startOn: addDays(TODAY, -90) })
      const id = await w.importLines([{ on, narration: 'SMS ALERT', debit: '50.00' }], {
        closing: '-50.00',
        periodTo: TODAY,
      })
      return { w, lineId: (await w.only(id)).id }
    })
    // The month is being locked (books row held FOR UPDATE) when the bank item arrives.
    let release = () => {}
    const released = new Promise<void>((r) => {
      release = r
    })
    let locked = () => {}
    const holding = new Promise<void>((r) => {
      locked = r
    })
    const lock = db.transaction(async (tx) => {
      await lockBooksForTest(tx, w.org, w.victoria.id, lockedThrough)
      locked()
      await released
    })
    await holding
    const item = apiOf(w.org.id, w.tunde.user).statements.bankItem({ lineId, kind: 'bank_charges' })
    // Give the bank item time to queue behind the books row, then let the lock commit.
    await new Promise((r) => setTimeout(r, 300))
    release()
    const [done] = await Promise.allSettled([item, lock])
    expect(done.status).toBe('fulfilled')
    const e = await db.execute<{ d: string }>(sql`select entry_date::text as d from journal_entries
      where organization_id = ${w.org.id} and source_type = 'bank_item' and source_id = ${lineId}`)
    expect(e.rows[0]?.d).toBe(addDays(lockedThrough, 1))
  })
})

describe('the truncate guards, run for real', T, () => {
  // TRUNCATE takes ACCESS EXCLUSIVE locks that other test files' writes queue behind. With a lock
  // timeout under Postgres's deadlock timeout (1 s) this call is always the one that gives up, so
  // it retries until it holds the locks and the guard answers.
  it('journal drafts (cascading to the rows and lines they clear) are never truncated', async () => {
    let refusal: string | null = null
    for (let i = 0; i < 50 && refusal === null; i++) {
      refusal = await db
        .transaction(async (tx) => {
          await tx.execute(sql`set local lock_timeout = '200ms'`)
          await tx.execute(sql`truncate journal_drafts cascade`)
          return 'truncated'
        })
        .then(
          (r) => r,
          (e: { cause?: { code?: string; message?: string } }) =>
            e.cause?.code === '55P03' ? null : (e.cause?.message ?? 'refused'),
        )
    }
    expect(refusal).not.toBeNull()
    expect(refusal).not.toBe('truncated')
  })
})

describe('Record bank item performance', T, () => {
  it('records 20 charges within the DB time budget', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines(
        Array.from({ length: 20 }, (_, i) => ({ narration: `SMS ALERT ${i}`, debit: '50.00' })),
        { closing: '-1000.00' },
      )
      const lines = await w.lines(id)
      const api = w.statements()
      const times: number[] = []
      for (const l of lines) {
        const t = performance.now()
        await api.bankItem({ lineId: l.id, kind: 'bank_charges' })
        times.push(performance.now() - t)
      }
      const p95 = [...times].sort((a, b) => a - b)[Math.floor(times.length * 0.95)] ?? 0
      // The call's whole time (routing, audit, the row read back) bounds its DB time from above.
      if (PERF) expect(p95).toBeLessThan(80)
    }))
})
