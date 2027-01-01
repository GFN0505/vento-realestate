import { lagosTodayIso, monthEndOf } from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { ledgerOf } from '@/modules/ledger/posting.test-world'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { approvalRequests, booksSettings, openingBalances } from './schema'
import { seedBooks } from './seed-books'
import { seedLedger } from './seed-ledger'
import { threadWorld } from './seed-thread.test-world'

// The golden thread's books (seed-books.ts): the seed's three live companies started through
// Aisha's send and Olumide's approval, Victoria Gardens (the holding) on the spec's figures and
// Parkview owing it on the same start, nothing on opening balance equity, the catch-up run to the
// end without stopping, and once only.

const companyId = async (tx: Parameters<typeof threadWorld>[0], org: string, name: string) => {
  const result = await tx.execute<{ id: string }>(sql`select id from entities
    where organization_id = ${org} and name = ${name}`)
  const id = result.rows[0]?.id
  if (!id) throw new Error(`no ${name}`)
  return id
}

// The thread's receipts are dated Lagos today, and the books start at the month-end before, so
// the month to check is today's: a fixed day falls before the start once the clock passes it.
const MONTH_END = monthEndOf(lagosTodayIso())

describe('seedBooks', { timeout: 120_000 }, () => {
  it('starts every company through send and approve, catches up, and runs once', () =>
    withRollback(async (tx) => {
      const w = await threadWorld(tx)
      await seedLedger(tx, { organizationId: w.org.id, owner: w.org.owner })
      const input = {
        organizationId: w.org.id,
        aisha: w.aisha.user,
        owner: w.org.owner,
        storage: w.storage,
      }
      const first = await seedBooks(tx, input)
      expect(first).toMatchObject({ started: 3, stopped: 0 })
      expect(first.posted).toBeGreaterThan(0)

      const books = await tx
        .select({
          entityId: booksSettings.entityId,
          startOn: booksSettings.ledgerStartOn,
          startedAt: booksSettings.startedAt,
          finishedAt: booksSettings.catchUpFinishedAt,
        })
        .from(booksSettings)
        .where(eq(booksSettings.organizationId, w.org.id))
      expect(books).toHaveLength(3)
      for (const b of books) {
        expect(b.startedAt).not.toBeNull()
        expect(b.finishedAt).not.toBeNull()
      }
      const victoria = await companyId(tx, w.org.id, 'Victoria Gardens Dev. Ltd')
      const parkview = await companyId(tx, w.org.id, 'Parkview Residences SPV Ltd')
      const startOf = (id: string) => books.find((b) => b.entityId === id)?.startOn
      expect(startOf(parkview)).toBe(startOf(victoria))

      const [opening] = await ledgerOf(tx, w.org.id, victoria)
      expect(opening).toMatchObject({
        key: 'opening_balance:posted',
        entryDate: startOf(victoria),
      })
      expect(opening?.lines).toEqual([
        expect.stringMatching(/^Dr 1100-\d\d 150000000\.00$/),
        'Dr 1410 420000000.00',
        'Dr 1710 50000000.00',
        'Cr 3010 10000000.00',
        'Cr 2430 610000000.00',
      ])
      const [parkviewOpening] = await ledgerOf(tx, w.org.id, parkview)
      expect(parkviewOpening?.lines).toEqual([
        expect.stringMatching(/^Dr 1100-\d\d 60000000\.00$/),
        'Cr 2510 50000000.00',
        'Cr 3010 10000000.00',
      ])
      // The land names its project; the pair names each other.
      const dims = await tx.execute<{
        code: string
        project: string | null
        other: string | null
      }>(sql`
        select a.code, p.name as project, e.name as other from journal_lines l
        join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
        left join projects p on p.organization_id = l.organization_id and p.id = l.project_id
        left join entities e on e.organization_id = l.organization_id and e.id = l.counterparty_entity_id
        where l.organization_id = ${w.org.id} and a.code in ('1410', '1710', '2510')
        order by a.code`)
      expect(dims.rows).toEqual([
        { code: '1410', project: 'Victoria Gardens Phase 2', other: null },
        { code: '1710', project: null, other: 'Parkview Residences SPV Ltd' },
        { code: '2510', project: null, other: 'Victoria Gardens Dev. Ltd' },
      ])
      // Nothing on opening balance equity in any company.
      const equity = await tx.execute<{ entity_id: string; net: string }>(sql`
        select l.entity_id, sum(l.debit - l.credit)::text as net from journal_lines l
        join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
        where l.organization_id = ${w.org.id} and a.code = '3200'
        group by l.entity_id having sum(l.debit - l.credit) <> 0`)
      expect(equity.rows).toEqual([])

      const requests = await tx
        .select({ status: approvalRequests.status })
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.organizationId, w.org.id),
            eq(approvalRequests.actionKey, 'finance.opening_balances.post'),
          ),
        )
      expect(requests.map((r) => r.status)).toEqual(['approved', 'approved', 'approved'])

      const again = await seedBooks(tx, input)
      expect(again).toEqual({ started: 3, posted: 0, stopped: 0 })
      const rounds = await tx
        .select({ id: openingBalances.id })
        .from(openingBalances)
        .where(and(eq(openingBalances.organizationId, w.org.id), isNull(openingBalances.postedAt)))
      expect(rounds).toEqual([])
    }))

  it('retypes a draft an earlier run left with other lines, and sends the seed’s own', () =>
    withRollback(async (tx) => {
      const { getOpenings, setOpeningLine } = await import('@/modules/ledger/openings/draft')
      const { seedContextOf } = await import('./seed-subscriptions')
      const w = await threadWorld(tx)
      await seedLedger(tx, { organizationId: w.org.id, owner: w.org.owner })
      const base = { organizationId: w.org.id, storage: w.storage }
      const aisha = await seedContextOf(tx, { ...base, grace: w.aisha.user })
      const lekki = await companyId(tx, w.org.id, 'Lekki Pearl Estates Ltd')
      const prepaid = (
        await tx.execute<{ id: string }>(sql`select id from ledger_accounts
          where organization_id = ${w.org.id} and code = '1240'`)
      ).rows[0]?.id
      const round = await getOpenings(aisha, lekki)
      await setOpeningLine(aisha, {
        entityId: lekki,
        version: round.version,
        line: { accountId: prepaid ?? '', side: 'debit', amount: '1.00' },
      })
      const result = await seedBooks(tx, { ...base, aisha: w.aisha.user, owner: w.org.owner })
      expect(result).toMatchObject({ started: 3, stopped: 0 })
      const [opening] = await ledgerOf(tx, w.org.id, lekki)
      expect(opening?.lines).toEqual([
        expect.stringMatching(/^Dr 1100-\d\d 35000000\.00$/),
        'Cr 3010 10000000.00',
        'Cr 2430 25000000.00',
      ])
    }))

  it('leaves every close checklist item done as at this month’s end but Kelechi’s held cash and Parkview’s unrevalued GBP, nothing locked', () =>
    withRollback(async (tx) => {
      const w = await threadWorld(tx)
      await seedLedger(tx, { organizationId: w.org.id, owner: w.org.owner })
      await seedBooks(tx, {
        organizationId: w.org.id,
        aisha: w.aisha.user,
        owner: w.org.owner,
        storage: w.storage,
      })
      const ctx = await contextFor(tx, w.org.owner, w.org)
      const books = await tx
        .select({ entityId: booksSettings.entityId, locked: booksSettings.lockedThrough })
        .from(booksSettings)
        .where(eq(booksSettings.organizationId, w.org.id))
      for (const b of books) {
        expect(b.locked).toBeNull()
        const list = await closeChecklistOf(ctx, { entityId: b.entityId, through: MONTH_END })
        // The seed holds Kelechi's ₦6m cash for AML review (seed-receipts.ts). Parkview holds GBP
        // with no closing rate at the month's end: the seed's one rate is older than the 7-day window, so
        // its revaluation stays open until someone adds that rate (slice 7 plan §11).
        const open = list.items.filter((i) => i.state !== 'done').map((i) => [i.key, i.detail])
        const expected: Record<string, unknown[]> = {
          'Lekki Pearl Estates Ltd': [
            ['aml_holds', '1 receipt held for AML review · ₦6,000,000.00'],
          ],
          'Parkview Residences SPV Ltd': [['revaluation', expect.stringContaining('GBP')]],
        }
        expect(open, list.companyName).toEqual(expected[list.companyName] ?? [])
      }
    }))
})
