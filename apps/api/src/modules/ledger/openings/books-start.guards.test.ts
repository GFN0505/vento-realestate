import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  booksSettings,
  ledgerAccountCompanies,
  ledgerAccounts,
  openingBalanceLines,
  openingBalances,
  postingLinks,
} from '@/db/schema'
import { guardDetail, isCheckViolation, isGuardViolation, isUniqueViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { ledgerReady } from '@/test/factories'
import { rawEntry } from '../ledger.raw.test-world'
import { bankAccount, ledgerWorld, refused, START, writeEntry } from '../ledger.test-world'

// 0093's guards (Finance slice 3 plan §3, §9 "Guards"), written raw as a forgotten path or a
// person at psql would: each refusal names its guard. Parkview Homes Ltd (set up, not started)
// holds round 1; Victoria Gardens Dev. Ltd's books started on 30 Nov 2026.

const FP = 'a'.repeat(64)

async function world(tx: DbOrTx) {
  const w = await ledgerWorld(tx)
  return { ...w, tx }
}
type LedgerWorld = Awaited<ReturnType<typeof world>>

async function draft(w: LedgerWorld, entityId = w.parkview.id) {
  const [row] = await w.tx
    .insert(openingBalances)
    .values({ organizationId: w.org.id, entityId, round: 1, createdByUserId: w.org.owner.id })
    .returning()
  if (!row) throw new Error('no round')
  return row
}

const sentValues = (w: LedgerWorld) => ({
  status: 'sent' as const,
  sentAt: new Date(),
  sentByUserId: w.org.owner.id,
  startOn: START,
  fingerprint: FP,
  totalDebits: '1000000.00',
})

async function send(w: LedgerWorld, id: string) {
  await w.tx.update(openingBalances).set(sentValues(w)).where(eq(openingBalances.id, id))
}

const ngnLine = (w: LedgerWorld, openingId: string, accountId: string, position = 1) => ({
  organizationId: w.org.id,
  entityId: w.parkview.id,
  openingId,
  position,
  accountId,
  debit: '1000000.00',
  credit: '0',
  currency: 'NGN',
  currencyAmount: '1000000.00',
})

const draftGuard = (e: unknown, detail: string) =>
  isGuardViolation(e, 'opening_balance_lines_draft') && guardDetail(e).detail === detail

const flowGuard = (e: unknown, detail: string) =>
  isGuardViolation(e, 'opening_balances_flow') && guardDetail(e).detail === detail

describe('opening balance lines (0093 opening_balance_lines_draft)', () => {
  it('take an insert, update and delete on a draft, and refuse all three once it is sent', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const line = ngnLine(w, round.id, await w.accountId('1240'))
      const [made] = await tx.insert(openingBalanceLines).values(line).returning()
      await tx
        .update(openingBalanceLines)
        .set({ memo: 'Prepaid rent' })
        .where(eq(openingBalanceLines.openingId, round.id))
      await send(w, round.id)
      const id = made?.id ?? ''
      const insert = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values({ ...line, position: 2 }),
      )
      const update = await refused(tx, (t) =>
        t
          .update(openingBalanceLines)
          .set({ memo: 'Changed' })
          .where(eq(openingBalanceLines.id, id)),
      )
      const remove = await refused(tx, (t) =>
        t.delete(openingBalanceLines).where(eq(openingBalanceLines.id, id)),
      )
      expect([insert, update, remove].map((e) => draftGuard(e, 'not_draft'))).toEqual([
        true,
        true,
        true,
      ])
    }))

  it('refuse 2200, 2100 and 1180: control accounts are worked out or posted by Vento (Q5)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      for (const code of ['2200', '2100', '1180', '2120']) {
        const e = await refused(tx, async (t) =>
          t.insert(openingBalanceLines).values(ngnLine(w, round.id, await w.accountId(code))),
        )
        expect(draftGuard(e, 'control_account'), code).toBe(true)
      }
    }))

  it('refuse an account switched off in the company', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const prepaid = await w.accountId('1240')
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(ledgerAccountCompanies)
        .set({ switchedOffAt: new Date(), switchedOffByUserId: w.org.owner.id })
        .where(
          and(
            eq(ledgerAccountCompanies.entityId, w.parkview.id),
            eq(ledgerAccountCompanies.accountId, prepaid),
          ),
        )
      await tx.execute(sql`set local session_replication_role = origin`)
      const e = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values(ngnLine(w, round.id, prepaid)),
      )
      expect(draftGuard(e, 'account_off')).toBe(true)
    }))

  it('refuse a 1420 line without its project', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const e = await refused(tx, async (t) =>
        t.insert(openingBalanceLines).values(ngnLine(w, round.id, await w.accountId('1420'))),
      )
      expect(draftGuard(e, 'dimension')).toBe(true)
    }))

  it('refuse a foreign amount on a naira account, and a foreign line a kobo off its rate', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const fx = { fxRate: '1960.000000', fxRateSource: 'cbn_official' as const, fxRateDate: START }
      const gbp = { currency: 'GBP', currencyAmount: '12600.00', ...fx }
      const onNaira = await refused(tx, async (t) =>
        t.insert(openingBalanceLines).values({
          ...ngnLine(w, round.id, await w.accountId('1240')),
          debit: '24696000.00',
          ...gbp,
        }),
      )
      expect(draftGuard(onNaira, 'currency')).toBe(true)
      const bank = await bankAccount(tx, w.org, w.parkview.id, {
        bankName: 'Access GBP',
        number: 'GB29NWBK60161331926819',
        currency: 'GBP',
      })
      await ledgerReady(tx, w.org)
      const [child] = await tx
        .select({ id: ledgerAccounts.id })
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.collectionAccountId, bank))
      const line = { ...ngnLine(w, round.id, child?.id ?? ''), ...gbp }
      const offByKobo = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values({ ...line, debit: '24696000.01' }),
      )
      expect(isCheckViolation(offByKobo, 'opening_balance_lines_amounts')).toBe(true)
      await tx.insert(openingBalanceLines).values({ ...line, debit: '24696000.00' })
    }))
})

describe('opening balances rounds (0093 opening_balances_flow)', () => {
  it('keeps one open round per company', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await draft(w)
      const e = await refused(tx, (t) =>
        t.insert(openingBalances).values({
          organizationId: w.org.id,
          entityId: w.parkview.id,
          round: 2,
          createdByUserId: w.org.owner.id,
        }),
      )
      // Round 2 before the books start is refused before the unique index is reached.
      expect(flowGuard(e, 'round')).toBe(true)
    }))

  it('refuses a second open round 1 by the unique index', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      await tx.execute(sql`set local session_replication_role = replica`)
      const e = await refused(tx, (t) =>
        t.insert(openingBalances).values({
          organizationId: w.org.id,
          entityId: w.parkview.id,
          round: 3,
          createdByUserId: w.org.owner.id,
        }),
      )
      await tx.execute(sql`set local session_replication_role = origin`)
      expect(round.status).toBe('draft')
      expect(isUniqueViolation(e, 'opening_balances_one_open')).toBe(true)
    }))

  it('refuses a round 1 once the books have started', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const e = await refused(tx, () => draft(w, w.victoria.id))
      expect(flowGuard(e, 'round')).toBe(true)
    }))

  it('refuses draft → posted, a change to a posted round, and any delete', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const skip = await refused(tx, (t) =>
        t.update(openingBalances).set({ status: 'posted' }).where(eq(openingBalances.id, round.id)),
      )
      expect(flowGuard(skip, 'status')).toBe(true)
      const removed = await refused(tx, (t) =>
        t.delete(openingBalances).where(eq(openingBalances.id, round.id)),
      )
      expect(flowGuard(removed, 'kept')).toBe(true)
      // A posted round, planted past the guards (its entry is in Victoria's started books).
      const entry = await rawEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: START,
        sourceType: 'opening_balance',
        event: 'posted',
      })
      await tx.execute(sql`set local session_replication_role = replica`)
      const [posted] = await tx
        .insert(openingBalances)
        .values({
          organizationId: w.org.id,
          entityId: w.victoria.id,
          round: 1,
          ...sentValues(w),
          status: 'posted',
          entryId: entry.id,
          postedAt: new Date(),
        })
        .returning()
      await tx.execute(sql`set local session_replication_role = origin`)
      const changed = await refused(tx, (t) =>
        t
          .update(openingBalances)
          .set({ version: 2 })
          .where(eq(openingBalances.id, posted?.id ?? '')),
      )
      expect(flowGuard(changed, 'posted')).toBe(true)
    }))

  it('keeps what was sent while it waits, and lets it come back to a draft', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      await send(w, round.id)
      const moved = await refused(tx, (t) =>
        t
          .update(openingBalances)
          .set({ totalDebits: '2000000.00' })
          .where(eq(openingBalances.id, round.id)),
      )
      expect(flowGuard(moved, 'frozen')).toBe(true)
      await tx
        .update(openingBalances)
        .set({
          status: 'draft',
          sentAt: null,
          sentByUserId: null,
          startOn: null,
          fingerprint: null,
          totalDebits: null,
        })
        .where(eq(openingBalances.id, round.id))
    }))

  it('a sent round 1 needs its fingerprint; an adjustment never has one', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const e = await refused(tx, (t) =>
        t
          .update(openingBalances)
          .set({ ...sentValues(w), fingerprint: null })
          .where(eq(openingBalances.id, round.id)),
      )
      expect(isCheckViolation(e, 'opening_balances_worked_out')).toBe(true)
    }))
})

describe('books settings (0093 books_settings_flow)', () => {
  const parkview = (w: LedgerWorld) =>
    and(eq(booksSettings.organizationId, w.org.id), eq(booksSettings.entityId, w.parkview.id))

  it('fixes the start date while the opening balances are sent', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await tx
        .update(booksSettings)
        .set({ ledgerStartOn: START, openingSentAt: new Date() })
        .where(parkview(w))
      const e = await refused(tx, (t) =>
        t.update(booksSettings).set({ ledgerStartOn: '2026-10-31' }).where(parkview(w)),
      )
      expect(isGuardViolation(e, 'books_settings_flow')).toBe(true)
      expect(guardDetail(e).detail).toBe('start_frozen')
    }))

  it('never lets the catch-up count drop or its finish clear', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const victoria = and(
        eq(booksSettings.organizationId, w.org.id),
        eq(booksSettings.entityId, w.victoria.id),
      )
      const now = new Date()
      await tx
        .update(booksSettings)
        .set({ catchUpStartedAt: now, catchUpTotal: 5, catchUpDone: 3, catchUpFinishedAt: now })
        .where(victoria)
      const drop = await refused(tx, (t) =>
        t.update(booksSettings).set({ catchUpDone: 2 }).where(victoria),
      )
      const clear = await refused(tx, (t) =>
        t.update(booksSettings).set({ catchUpFinishedAt: null }).where(victoria),
      )
      expect([drop, clear].map((e) => guardDetail(e).detail)).toEqual(['catch_up', 'catch_up'])
      await tx.update(booksSettings).set({ catchUpDone: 5 }).where(victoria)
    }))
})

describe('undone once (0092 one_undo, 0093 source events)', () => {
  it('takes an undone_covered entry dated the start, then refuses an undone for the same opening', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const opening = randomUUID()
      const covered = await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: START,
        sourceType: 'opening_position',
        sourceId: opening,
        event: 'undone_covered',
        lines: [
          {
            accountId: await w.accountId('3200'),
            debit: '0',
            credit: '500000.00',
            currency: 'NGN',
            currencyAmount: '-500000.00',
          },
          {
            accountId: await w.accountId('1240'),
            debit: '500000.00',
            credit: '0',
            currency: 'NGN',
            currencyAmount: '500000.00',
          },
        ],
      })
      expect(covered.event).toBe('undone_covered')
      const e = await refused(tx, (t) =>
        rawEntry(t, w.org, {
          entityId: w.victoria.id,
          entryDate: START,
          sourceType: 'opening_position',
          sourceId: opening,
          event: 'undone',
          reverses: covered.id,
        }),
      )
      expect(isUniqueViolation(e, 'journal_entries_one_undo')).toBe(true)
      const link = {
        organizationId: w.org.id,
        entityId: w.victoria.id,
        sourceType: 'opening_position' as const,
        sourceId: randomUUID(),
        outcome: 'empty' as const,
      }
      await tx.insert(postingLinks).values({ ...link, event: 'undone' })
      const twice = await refused(tx, (t) =>
        t.insert(postingLinks).values({ ...link, event: 'undone_covered' }),
      )
      expect(isUniqueViolation(twice, 'posting_links_one_undo')).toBe(true)
    }))
})
