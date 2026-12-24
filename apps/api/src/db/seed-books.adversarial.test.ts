import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { getBooks, updateBooks } from '@/modules/ledger/books-settings'
import { balanceWithEquity, getOpenings, setOpeningLine } from '@/modules/ledger/openings/draft'
import { sendOpenings } from '@/modules/ledger/openings/send'
import { ledgerOf } from '@/modules/ledger/posting.test-world'
import { withRollback } from '@/test/db'
import {
  approvalRequests,
  auditEvents,
  journalEntries,
  ledgerAccounts,
  openingBalances,
} from './schema'
import { seedBooks } from './seed-books'
import { seedLedger } from './seed-ledger'
import { seedContextOf } from './seed-subscriptions'
import { threadWorld } from './seed-thread.test-world'

// The books seed on the edges: run over and over it changes nothing, and picks up where an
// earlier run (or a person) left off: a round already sent is approved, not sent a second time.

const T = { timeout: 120_000 }

async function prepared(tx: Parameters<typeof threadWorld>[0]) {
  const w = await threadWorld(tx)
  await seedLedger(tx, { organizationId: w.org.id, owner: w.org.owner })
  const input = {
    organizationId: w.org.id,
    aisha: w.aisha.user,
    owner: w.org.owner,
    storage: w.storage,
  }
  return { w, input }
}

async function counts(tx: Parameters<typeof threadWorld>[0], organizationId: string) {
  const rows = await tx.execute<{ what: string; n: number }>(sql`
    select 'entries' as what, count(*)::int as n from journal_entries where organization_id = ${organizationId}
    union all select 'lines', count(*)::int from journal_lines where organization_id = ${organizationId}
    union all select 'requests', count(*)::int from approval_requests where organization_id = ${organizationId} and action_key = 'finance.opening_balances.post'
    union all select 'rounds', count(*)::int from opening_balances where organization_id = ${organizationId}
    union all select 'opening_lines', count(*)::int from opening_balance_lines where organization_id = ${organizationId}
    union all select 'audit', count(*)::int from audit_events where organization_id = ${organizationId}
    union all select 'links', count(*)::int from posting_links where organization_id = ${organizationId}`)
  return Object.fromEntries(rows.rows.map((r) => [r.what, r.n]))
}

describe('seedBooks run again and again', T, () => {
  it('changes no row on the second or the third run, and the starts stay put', () =>
    withRollback(async (tx) => {
      const { w, input } = await prepared(tx)
      await seedBooks(tx, input)
      const afterFirst = await counts(tx, w.org.id)
      expect(afterFirst.entries).toBeGreaterThan(0)
      const startsFirst = await tx.execute<{ entity_id: string; ledger_start_on: string }>(sql`
        select entity_id, ledger_start_on::text from books_settings
        where organization_id = ${w.org.id} order by entity_id`)
      for (let run = 2; run <= 3; run++) {
        expect(await seedBooks(tx, input), `run ${run}`).toEqual({
          started: 3,
          posted: 0,
          stopped: 0,
        })
        expect(await counts(tx, w.org.id), `run ${run}`).toEqual(afterFirst)
      }
      const startsLast = await tx.execute<{ entity_id: string; ledger_start_on: string }>(sql`
        select entity_id, ledger_start_on::text from books_settings
        where organization_id = ${w.org.id} order by entity_id`)
      expect(startsLast.rows).toEqual(startsFirst.rows)
    }))

  it('keeps every entry balanced and its numbers gapless per company', () =>
    withRollback(async (tx) => {
      const { w, input } = await prepared(tx)
      await seedBooks(tx, input)
      const imbalance = await tx.execute<{ id: string }>(sql`
        select e.id from journal_entries e join journal_lines l
          on l.organization_id = e.organization_id and l.entry_id = e.id
        where e.organization_id = ${w.org.id}
        group by e.id having sum(l.debit - l.credit) <> 0`)
      expect(imbalance.rows).toEqual([])
      const gaps = await tx.execute<{ entity_id: string }>(sql`
        select entity_id from journal_entries where organization_id = ${w.org.id}
        group by entity_id having max(number) <> count(*)`)
      expect(gaps.rows).toEqual([])
    }))

  it('approves a round that was already sent instead of sending a second one', () =>
    withRollback(async (tx) => {
      const { w, input } = await prepared(tx)
      const aisha = await seedContextOf(tx, {
        organizationId: w.org.id,
        storage: w.storage,
        grace: w.aisha.user,
      })
      const victoria = (
        await tx.execute<{ id: string }>(sql`select id from entities
          where organization_id = ${w.org.id} and name = 'Victoria Gardens Dev. Ltd'`)
      ).rows[0]?.id
      if (!victoria) throw new Error('no Victoria')
      const books = await getBooks(aisha, victoria)
      await updateBooks(aisha, {
        entityId: victoria,
        version: books.version,
        ledgerStartOn: books.suggestedStartOn ?? '',
      })
      const [prepaid] = await tx
        .select({ id: ledgerAccounts.id })
        .from(ledgerAccounts)
        .where(and(eq(ledgerAccounts.organizationId, w.org.id), eq(ledgerAccounts.code, '1240')))
      const round = await getOpenings(aisha, victoria)
      const typed = await setOpeningLine(aisha, {
        entityId: victoria,
        version: round.version,
        line: { accountId: prepaid?.id ?? '', side: 'debit', amount: '123456.78' },
      })
      const balanced = await balanceWithEquity(aisha, {
        entityId: victoria,
        version: typed.version,
      })
      await sendOpenings(aisha, { entityId: victoria, version: balanced.version, note: 'By hand' })
      const result = await seedBooks(tx, input)
      expect(result).toMatchObject({ started: 3, stopped: 0 })
      const requests = await tx
        .select({ status: approvalRequests.status, subject: approvalRequests.subjectId })
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.organizationId, w.org.id),
            eq(approvalRequests.actionKey, 'finance.opening_balances.post'),
          ),
        )
      expect(requests.filter((r) => r.status !== 'approved')).toEqual([])
      expect(requests).toHaveLength(3)
      const entries = await ledgerOf(tx, w.org.id, victoria)
      expect(entries[0]?.lines).toEqual(['Dr 1240 123456.78', 'Cr 3200 123456.78'])
      const rounds = await tx
        .select({ round: openingBalances.round })
        .from(openingBalances)
        .where(
          and(eq(openingBalances.organizationId, w.org.id), eq(openingBalances.entityId, victoria)),
        )
      expect(rounds).toEqual([{ round: 1 }])
      expect(await tx.select({ id: journalEntries.id }).from(journalEntries).limit(1)).toHaveLength(
        1,
      )
      const started = await tx
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.books.started'),
          ),
        )
      expect(started).toHaveLength(3)
    }))
})
