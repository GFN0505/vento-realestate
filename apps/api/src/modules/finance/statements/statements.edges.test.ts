import { subscriptionRef } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { receipts, subscriptions } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { statementsWorld } from './statements.test-world'

// Finance slice 14 PR 1 (plan §9 "Edges" and "Guards"): a foreign-currency line with its rate and
// naira equivalent, a Paystack settlement link, and the database guards that keep a line the
// bank's and a match explained only by its own money.

const T = { timeout: 60_000 }

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0]

async function guardOf(tx: Tx, query: ReturnType<typeof sql>) {
  await tx.execute(sql`savepoint g`)
  try {
    await tx.execute(query)
    await tx.execute(sql`release savepoint g`)
    return null
  } catch (error) {
    await tx.execute(sql`rollback to savepoint g`)
    const e = (error as { cause?: { constraint?: string; code?: string } }).cause
    return { code: e?.code, constraint: e?.constraint }
  }
}

describe('a foreign-currency line', T, () => {
  it('is a Check, and its receipt keeps the rate, its source and date and the naira', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const gbp = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const [s] = await tx
        .select({ number: subscriptions.number })
        .from(subscriptions)
        .where(eq(subscriptions.id, gbp))
      const ref = subscriptionRef(s?.number ?? 0)
      const id = await w.importLines([{ narration: `SWIFT CHIDI ${ref}`, credit: '1,000.00' }], {
        account: w.vgGbp,
        closing: '1000.00',
      })
      const line = await w.only(id)
      expect(line.proposal).toBe('check')
      const fx = { rate: '1955.50', source: 'bank' as const, date: TODAY }
      const p = await w.statements().matchPreview({ lineId: line.id, subscriptionId: gbp, fx })
      expect(p.method).toBe('foreign_transfer')
      const out = await w.statements().matchLine({
        lineId: line.id,
        subscriptionId: gbp,
        expectedAllocation: p.digest,
        fx,
      })
      const [r] = await tx.select().from(receipts).where(eq(receipts.id, out.receipt.id))
      expect(r).toMatchObject({
        amount: '1000.00',
        currency: 'GBP',
        fxRate: '1955.500000',
        fxRateSource: 'bank',
        fxRateDate: TODAY,
        amountNgn: '1955500.00',
        method: 'foreign_transfer',
      })
    }))

  it('is refused without a rate, and a naira sale is refused on it', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const gbp = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const id = await w.importLines([{ narration: 'SWIFT CHIDI', credit: '1,000.00' }], {
        account: w.vgGbp,
        closing: '1000.00',
      })
      const line = await w.only(id)
      const p = await w.statements().matchPreview({ lineId: line.id, subscriptionId: gbp })
      await expect(
        w
          .statements()
          .matchLine({ lineId: line.id, subscriptionId: gbp, expectedAllocation: p.digest }),
      ).rejects.toMatchObject({ data: { reason: 'fx_needed' } })
      await expect(
        w.statements().matchPreview({ lineId: line.id, subscriptionId: w.sale }),
      ).rejects.toMatchObject({ data: { reason: 'wrong_currency' } })
      expect((await w.only(id)).match).toBeNull()
    }))
})

describe('a Paystack settlement line', T, () => {
  it('is proposed and linked, and posts nothing', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      // A settlement row as slice 13 stores it; its connection isn't this test's subject.
      await tx.execute(sql`set local session_replication_role = replica`)
      const made = await tx.execute<{ id: string }>(sql`
        insert into paystack_settlements (organization_id, entity_id, connection_id, account_ref,
          mode, paystack_id, currency, total_processed, total_fees, total_amount,
          effective_amount, settled_on, bank_account_id, gateway_account_id, payments, expected,
          difference, "check")
        values (${w.org.id}, ${w.victoria.id}, gen_random_uuid(), gen_random_uuid(), 'test',
          '3090024', 'NGN', 2500000, 37500, 2462500, 2462500, ${TODAY}, ${w.wema},
          gen_random_uuid(), 1, 2462500, 0, 'agrees')
        returning id`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const settlementId = made.rows[0]?.id
      const before = await w.bankBalance()
      const id = await w.importLines([{ narration: 'PAYSTACK PAYOUT', credit: '2,462,500.00' }], {
        closing: '0.00',
      })
      const line = await w.only(id)
      expect(line.proposal).toBe('settlement')
      const out = await w.confirm(id, [line.id])
      expect(out.done).toEqual([{ lineId: line.id, match: 'settlement_linked', receipt: null }])
      expect((await w.only(id)).paystack_settlement_id).toBe(settlementId)
      expect(await w.bankBalance()).toBe(before)
    }))
})

describe('the statement guards', T, () => {
  it("keep the bank's figures, refuse a raw delete and a match to other money", () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const other = await w.record(w.tunde.user, w.sale, '1000000.00')
      const id = await w.importLines([{ narration: 'NIP', credit: '2,000,000.00' }], {
        closing: '0.00',
      })
      const line = await w.only(id)
      const kept = { code: '23514', constraint: 'bank_statement_lines_kept' }
      expect(
        await guardOf(tx, sql`update bank_statement_lines set amount = 1 where id = ${line.id}`),
      ).toEqual(kept)
      expect(
        await guardOf(tx, sql`delete from bank_statement_lines where id = ${line.id}`),
      ).toEqual(kept)
      expect(
        await guardOf(
          tx,
          sql`update bank_statement_lines set match = 'receipt_linked',
            receipt_id = ${other.receipt.id}, matched_by_user_id = ${w.tunde.user.id},
            matched_at = now() where id = ${line.id}`,
        ),
      ).toEqual({ code: '23514', constraint: 'bank_line_targets' })
      expect(
        await guardOf(tx, sql`update bank_statements set closing_balance = 1 where id = ${id}`),
      ).toEqual({ code: '23514', constraint: 'bank_statements_kept' })
      // Read from pg_trigger, not run (test/db.ts): a TRUNCATE's locks deadlock parallel files.
      expect(await truncateGuardedTables(tx)).toContain('bank_statement_lines')
    }))

  it('unmatch a line only through its receipt reversal', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([{ narration: 'NIP', credit: '1,000,000.00' }], {
        closing: '0.00',
      })
      const line = await w.only(id)
      await w.match(line.id)
      expect(
        await guardOf(
          tx,
          sql`update bank_statement_lines set match = null, receipt_id = null, posted_on = null,
            matched_by_user_id = null, matched_at = null, matched_digest = null
            where id = ${line.id}`,
        ),
      ).toEqual({ code: '23514', constraint: 'bank_statement_lines_kept' })
      expect(
        await guardOf(
          tx,
          sql`update bank_statement_lines set left_note = 'Later please'
          where id = ${line.id}`,
        ),
      ).not.toBeNull()
    }))
})

describe('money already recorded elsewhere', T, () => {
  it('Confirm skips an exact line once a receipt typed by hand may explain it', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const [s] = await tx
        .select({ number: subscriptions.number })
        .from(subscriptions)
        .where(eq(subscriptions.id, w.sale))
      const id = await w.importLines(
        [{ narration: `TRF ${subscriptionRef(s?.number ?? 0)}`, credit: '25,500,000.00' }],
        { closing: '0.00' },
      )
      const line = await w.only(id)
      const digest = await w.digestOf(id, line.id)
      // Recorded by hand after the import, with no Check again: the digest is still the page's.
      const byHand = await w.record(w.tunde.user, w.sale, '25500000.00')
      const out = await w
        .statements()
        .confirm({ lineIds: [line.id], expected: { [line.id]: digest } })
      expect(out.done).toEqual([])
      expect(out.skipped[0]?.words).toBe(
        `${byHand.receipt.number} may be this line; check it again.`,
      )
      const n = await tx.execute<{ n: number }>(sql`select count(*)::int as n from receipts
        where subscription_id = ${w.sale}`)
      expect(n.rows[0]?.n).toBe(1)
    }))

  it('a receipt held for AML review is only ever a Check, and can be linked', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const held = await w.record(w.tunde.user, w.sale, '6000000.00', { method: 'cash' })
      expect(held.held).toBe(true)
      const id = await w.importLines([{ narration: 'CASH LODGEMENT', credit: '6,000,000.00' }], {
        closing: '0.00',
      })
      const line = await w.only(id)
      expect(line.proposal).toBe('check')
      const [shown] = (
        await w.statements().lines({ statementId: id, tab: 'check', page: 1, pageSize: 5 })
      ).items
      expect(shown?.proposalWords).toBe(`${held.receipt.number} is held for AML review · link it`)
      await w.statements().link({ lineId: line.id, receiptId: held.receipt.id })
      expect((await w.only(id)).match).toBe('receipt_linked')
    }))

  it('a not-naira settlement is never linked', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      await tx.execute(sql`set local session_replication_role = replica`)
      const made = await tx.execute<{ id: string }>(sql`
        insert into paystack_settlements (organization_id, entity_id, connection_id, account_ref,
          mode, paystack_id, currency, total_processed, total_fees, total_amount,
          effective_amount, settled_on, bank_account_id, gateway_account_id, payments, expected,
          difference, "check")
        values (${w.org.id}, ${w.victoria.id}, gen_random_uuid(), gen_random_uuid(), 'test',
          'FX1', 'NGN', 100000, 0, 100000, 100000, ${TODAY}, ${w.wema}, gen_random_uuid(), 1,
          100000, 0, 'not_naira')
        returning id`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const id = await w.importLines([{ narration: 'PAYSTACK', credit: '100,000.00' }], {
        closing: '0.00',
      })
      const line = await w.only(id)
      expect(line.proposal).toBe('none')
      await expect(
        w.statements().link({ lineId: line.id, settlementId: made.rows[0]?.id ?? '' }),
      ).rejects.toMatchObject({ data: { reason: 'not_a_candidate' } })
    }))
})

describe('the balance check on a foreign account', T, () => {
  it('agrees in the currency when a revaluation moved only the naira', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const gbp = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const id = await w.importLines([{ narration: 'SWIFT CHIDI', credit: '1,000.00' }], {
        account: w.vgGbp,
        closing: '1000.00',
      })
      const line = await w.only(id)
      const fx = { rate: '1960', source: 'cbn_official' as const, date: TODAY }
      const p = await w.statements().matchPreview({ lineId: line.id, subscriptionId: gbp, fx })
      await w.statements().matchLine({
        lineId: line.id,
        subscriptionId: gbp,
        expectedAllocation: p.digest,
        fx,
      })
      // A revaluation's entry as slice 7 posts it: naira only on the bank, nil in pounds.
      const ids = await tx.execute<{ bank: string; gain: string; n: number }>(sql`
        select (select id from ledger_accounts where organization_id = ${w.org.id}
            and collection_account_id = ${w.vgGbp}) as bank,
          (select id from ledger_accounts where organization_id = ${w.org.id}
            and entity_id is null and code = '7110') as gain,
          (select coalesce(max(number), 0) + 1 from journal_entries
            where organization_id = ${w.org.id} and entity_id = ${w.victoria.id})::int as n`)
      const x = ids.rows[0]
      if (!x?.bank || !x.gain) throw new Error('accounts')
      await tx.execute(sql`set local session_replication_role = replica`)
      const e = await tx.execute<{ id: string }>(sql`
        insert into journal_entries (organization_id, entity_id, number, entry_date, source_type,
          source_id, event, description, line_count)
        values (${w.org.id}, ${w.victoria.id}, ${x.n}, ${TODAY}, 'fx_revaluation',
          gen_random_uuid(), 'posted', 'FX revaluation', 2) returning id`)
      const entry = e.rows[0]?.id
      await tx.execute(sql`
        insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
          account_id, debit, credit, currency, currency_amount, fx_rate, fx_rate_source,
          fx_rate_date)
        values (${w.org.id}, ${w.victoria.id}, ${entry}, ${TODAY}, 1, ${x.bank}, 5000, 0, 'GBP', 0,
            1965, 'cbn_official', ${TODAY}),
          (${w.org.id}, ${w.victoria.id}, ${entry}, ${TODAY}, 2, ${x.gain}, 0, 5000, 'NGN', -5000,
            null, null, null)`)
      await tx.execute(sql`set local session_replication_role = origin`)
      expect((await w.statements().get({ id })).balanceCheck).toMatchObject({
        state: 'agrees',
        currency: 'GBP',
        ledger: '1000.00',
      })
    }))
})

describe('the close checklist item', T, () => {
  it('leaves an archived account out', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      await w.importLines([{ narration: 'NIP', credit: '1,000.00' }], { closing: '1.00' })
      expect((await w.check()).count).toBe(1)
      await tx.execute(sql`update collection_accounts set archived_at = now(),
        archived_by_user_id = ${w.org.owner.id} where id = ${w.wema}`)
      expect(await w.check()).toMatchObject({ state: 'done', count: 0 })
    }))
})
