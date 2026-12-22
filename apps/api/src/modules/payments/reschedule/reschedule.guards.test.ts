import { addDays, Decimal } from '@vento/shared'
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  approvalRequests,
  receiptAllocations,
  receipts,
  scheduleReschedules,
  scheduleRows,
  subscriptions,
} from '@/db/schema'
import { type GuardName, isGuardViolation, isUniqueViolation } from '@/lib/errors'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { applyRescheduleRows } from './apply-rows'
import { INSTALMENT, type RescheduleWorld, rescheduleWorld } from './reschedule.test-world'

// 0087's guards (Sales slice 8 plan §3): each refuses with its name, inside a savepoint so the
// test's transaction carries on. The at-commit checks are made immediate inside the savepoint,
// one by name, so they run without committing and only the guard under test speaks.

const T = { timeout: 30_000 }
const NEXT = addDays(TODAY, 30)
/** A pound sale's rate with pence in it, so the naira amount has to round. */
const RATE = '1987.654321'

/** Runs `write` in a savepoint (then the named at-commit check), and returns what it threw. */
async function attempt(tx: DbOrTx, write: (sp: DbOrTx) => Promise<unknown>, atCommit?: string) {
  const e = await tx
    .transaction(async (sp) => {
      await write(sp)
      if (atCommit) await sp.execute(sql`set constraints ${sql.raw(atCommit)} immediate`)
    })
    .then(() => null)
    .catch((err: unknown) => err)
  if (atCommit) await tx.execute(sql`set constraints ${sql.raw(atCommit)} deferred`)
  return e
}

async function refused(
  tx: DbOrTx,
  name: GuardName,
  write: (sp: DbOrTx) => Promise<unknown>,
  atCommit?: string,
) {
  const e = await attempt(tx, write, atCommit)
  expect(
    isGuardViolation(e, name),
    `${name}: ${String((e as { cause?: unknown })?.cause ?? e)}`,
  ).toBe(true)
}

/** Instalment 2 part paid ₦1,000,000.00 by two receipts (₦600,000.00, then ₦400,000.00). */
const partPaid = (w: RescheduleWorld) => w.partPaid('A-02', [INSTALMENT, '600000.00', '400000.00'])

async function liveRow(tx: DbOrTx, sub: string, label: string) {
  const [r] = await tx
    .select()
    .from(scheduleRows)
    .where(
      and(
        eq(scheduleRows.subscriptionId, sub),
        eq(scheduleRows.label, label),
        sql`${scheduleRows.voidedAt} is null`,
      ),
    )
  if (!r) throw new Error(`no live ${label}`)
  return r
}

describe('schedule_reschedules_flow', T, () => {
  it('ties a reschedule to its own approved request, matching what was asked', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const { values, facts, requestId } = await w.prepare(sub, { months: 12, nextDueOn: NEXT })
      const asked = {
        fromVersion: 1,
        months: 12,
        nextDueOn: NEXT,
        received: facts.received,
        balance: values.balance,
      }
      const insert = (o: Partial<typeof values>) => (sp: DbOrTx) =>
        sp.insert(scheduleReschedules).values({ ...values, ...o })
      /** In the savepoint: the prepared request set aside (one pending per sale), then this one. */
      const withRequest =
        (
          o: { actionKey?: string; decided?: boolean },
          p: Partial<typeof asked> = {},
          row: Partial<typeof values> = {},
        ) =>
        async (sp: DbOrTx) => {
          await sp
            .update(approvalRequests)
            .set({ status: 'cancelled', decidedAt: new Date() })
            .where(eq(approvalRequests.id, requestId))
          const id = await w.approvedRequest(sub, { ...asked, ...p }, w.grace, o)
          await insert({ approvalRequestId: id, ...row })(sp)
        }
      await refused(tx, 'schedule_reschedules_flow', withRequest({ decided: false }))
      await refused(
        tx,
        'schedule_reschedules_flow',
        withRequest({ actionKey: 'sales.subscription.end' }),
      )
      for (const o of [
        { months: 11 },
        { requestedByUserId: w.aisha.user.id },
        { received: '1.00' },
        { fromVersion: 2, toVersion: 3 },
      ]) {
        await refused(tx, 'schedule_reschedules_flow', insert(o))
      }
      // The request's own figures, but a start date already past.
      const yesterday = addDays(TODAY, -1)
      await refused(
        tx,
        'schedule_reschedules_flow',
        withRequest({}, { nextDueOn: yesterday }, { nextDueOn: yesterday }),
      )
      // As asked, it is written.
      expect(await attempt(tx, insert({}))).toBeNull()
    }))

  it('ties a pound reschedule to the sale’s currency and rate, with its naira amount half up', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await w.partPaid('A-02', ['20000.00'], { fx: RATE })
      const { values } = await w.prepare(sub, { months: 12, nextDueOn: NEXT })
      const insert = (o: Partial<typeof values>) => (sp: DbOrTx) =>
        sp.insert(scheduleReschedules).values({ ...values, ...o })
      // What `amountNgn` gives: the balance at the sale's rate, half up to the kobo.
      expect(values.amountNgn).toBe(new Decimal(values.balance).times(RATE).toFixed(2))
      const naira = (rate: string) => new Decimal(values.balance).times(rate).toFixed(2)
      for (const o of [
        { currency: 'USD' },
        { fxRate: '1900.000000', amountNgn: naira('1900') },
        // Another rate on the record, its naira amount still the sale's: the rate alone refuses.
        { fxRate: '1987.654322' },
        { amountNgn: new Decimal(values.amountNgn).plus('0.01').toFixed(2) },
        { amountNgn: new Decimal(values.amountNgn).minus('0.01').toFixed(2) },
        { amountNgn: values.balance },
      ]) {
        await refused(tx, 'schedule_reschedules_flow', insert(o))
      }
      expect(await attempt(tx, insert({}))).toBeNull()
    }))

  it('refuses a naira reschedule recorded in another currency or with a rate', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const { values } = await w.prepare(sub, { months: 12, nextDueOn: NEXT })
      const naira = new Decimal(values.balance).times(RATE).toFixed(2)
      for (const o of [
        { currency: 'GBP', fxRate: RATE, amountNgn: naira },
        { amountNgn: new Decimal(values.balance).plus('0.01').toFixed(2) },
      ]) {
        await refused(tx, 'schedule_reschedules_flow', (sp) =>
          sp.insert(scheduleReschedules).values({ ...values, ...o }),
        )
      }
    }))

  it('refuses a reschedule while cash on the sale is held, or on a sale that is not active', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub, receiptIds } = await partPaid(w)
      const { values } = await w.prepare(sub, { months: 12, nextDueOn: NEXT })
      const insert = (sp: DbOrTx) => sp.insert(scheduleReschedules).values(values)
      // Test-only: one receipt reads held for AML review (its counted amount doesn't change).
      await refused(tx, 'schedule_reschedules_flow', async (sp) => {
        await sp.execute(sql`set local session_replication_role = replica`)
        await sp
          .update(receipts)
          .set({ status: 'held', heldAt: new Date(), holdReason: 'cash_limit', method: 'cash' })
          .where(eq(receipts.id, receiptIds[2] ?? ''))
        await sp.execute(sql`set local session_replication_role = origin`)
        await insert(sp)
      })
      await refused(tx, 'schedule_reschedules_flow', async (sp) => {
        await sp.execute(sql`set local session_replication_role = replica`)
        await sp
          .update(subscriptions)
          .set({ status: 'completed', completedAt: new Date() })
          .where(eq(subscriptions.id, sub))
        await sp.execute(sql`set local session_replication_role = origin`)
        await insert(sp)
      })
    }))

  it('keeps a reschedule as recorded: never changed or deleted', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const { rescheduleId } = await w.reschedule(sub, { months: 12, nextDueOn: NEXT })
      for (const q of [
        sql`update schedule_reschedules set note = 'Changed later' where id = ${rescheduleId}`,
        sql`update schedule_reschedules set balance = balance + 1 where id = ${rescheduleId}`,
        sql`delete from schedule_reschedules where id = ${rescheduleId}`,
      ]) {
        await refused(tx, 'schedule_reschedules_flow', (sp) => sp.execute(q))
      }
      expect(
        await attempt(tx, (sp) =>
          sp.execute(sql`update schedule_reschedules set updated_at = now()
            where id = ${rescheduleId}`),
        ),
      ).toBeNull()
    }))
})

describe('schedule_reschedules_rows (at commit)', T, () => {
  /** The record written, then the rows applied with `change` to what's applied. */
  async function applyWith(
    w: RescheduleWorld,
    sub: string,
    change: (a: Awaited<ReturnType<RescheduleWorld['prepare']>>) => {
      values?: Record<string, unknown>
      rows?: Awaited<ReturnType<RescheduleWorld['prepare']>>['built']['rows']
      moves?: Awaited<ReturnType<RescheduleWorld['prepare']>>['facts']['moves']
    },
  ) {
    const p = await w.prepare(sub, { months: 12, nextDueOn: NEXT })
    const c = change(p)
    const target = await w.saleSub(sub)
    return async (sp: DbOrTx) => {
      const [r] = await sp
        .insert(scheduleReschedules)
        .values({ ...p.values, ...c.values })
        .returning({ id: scheduleReschedules.id })
      await applyRescheduleRows(sp, w.seam, target, {
        rescheduleId: r?.id ?? '',
        rows: c.rows ?? p.built.rows,
        voidIds: p.facts.voidIds,
        moves: c.moves ?? p.facts.moves,
      })
    }
  }

  it('refuses rows that are not the ones approved', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const write = await applyWith(w, sub, (p) => ({
        values: { rowsAfter: [...p.built.rows, p.built.rows[1]] },
      }))
      await refused(tx, 'schedule_reschedules_rows', write, 'schedule_reschedules_rows')
    }))

  it('refuses a part row its moved allocations do not pay, and money left on a void row', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const write = await applyWith(w, sub, (p) => ({ moves: p.facts.moves.slice(0, 1) }))
      await refused(tx, 'schedule_reschedules_rows', write, 'schedule_reschedules_rows')
    }))
})

describe('schedule_rows_balance: the charge rule (at commit)', T, () => {
  it('refuses a charge whose live rows fall short, even when the total holds', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      await w.addCharges([{ name: 'Legal fee', amount: '500000.00', due: 'with_deposit' }])
      const sub = await w.offer('A-02')
      await w.pay(sub, w.total([(await w.moneyOf(sub)).depositAmount, '200000.00']))
      const p = await w.prepare(sub, { months: 6, nextDueOn: NEXT })
      // ₦100,000.00 off the legal fee's rest, onto the first new instalment: same total.
      const rows = p.built.rows.map((r) => {
        if (r.label === 'Legal fee' && !r.part) return { ...r, amount: '200000.00' }
        if (r.kind === 'instalment' && r.dueOn === NEXT) {
          return { ...r, amount: w.total([r.amount, '100000.00']) }
        }
        return r
      })
      const target = await w.saleSub(sub)
      const e = await attempt(
        tx,
        async (sp) => {
          const [r] = await sp
            .insert(scheduleReschedules)
            .values(p.values)
            .returning({ id: scheduleReschedules.id })
          await applyRescheduleRows(sp, w.seam, target, {
            rescheduleId: r?.id ?? '',
            rows,
            voidIds: p.facts.voidIds,
            moves: p.facts.moves,
          })
        },
        'schedule_rows_balance',
      )
      expect(isGuardViolation(e, 'schedule_rows_balance')).toBe(true)
      expect(String((e as { cause?: unknown }).cause)).toMatch(/a charge's live rows/)
    }))
})

describe('schedule_rows_balance: a charge split outside a reschedule (0074 kept)', T, () => {
  it('refuses two live rows for one charge that no reschedule wrote, even adding up', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      await w.addCharges([{ name: 'Legal fee', amount: '500000.00', due: 'with_deposit' }])
      const sub = await w.offer('A-02')
      const fee = await liveRow(tx, sub, 'Legal fee')
      const [last] = await tx
        .select({ position: sql<number>`max(${scheduleRows.position})` })
        .from(scheduleRows)
        .where(eq(scheduleRows.subscriptionId, sub))
      const e = await attempt(
        tx,
        async (sp) => {
          // Test-only: the fee split ₦300,000.00 + ₦200,000.00, neither row naming a reschedule.
          await sp.execute(sql`set local session_replication_role = replica`)
          await sp
            .update(scheduleRows)
            .set({ amount: '300000.00' })
            .where(eq(scheduleRows.id, fee.id))
          const { id: _i, createdAt: _c, updatedAt: _u, ...copy } = fee
          await sp
            .insert(scheduleRows)
            .values({ ...copy, position: (last?.position ?? 0) + 1, amount: '200000.00' })
          await sp.execute(sql`set local session_replication_role = origin`)
          // Any ordinary write to the sale's rows queues the at-commit check.
          await sp
            .update(scheduleRows)
            .set({ updatedAt: new Date() })
            .where(eq(scheduleRows.id, fee.id))
        },
        'schedule_rows_balance',
      )
      expect(isGuardViolation(e, 'schedule_rows_balance')).toBe(true)
      expect(String((e as { cause?: unknown }).cause)).toMatch(/a charge's live rows/)
    }))
})

describe('schedule_rows_fixed: the reschedule columns and the rescheduled void', T, () => {
  it('voids a row as rescheduled only with its sale’s reschedule, and freezes the new columns', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const row = await liveRow(tx, sub, 'Instalment 5')
      await refused(tx, 'schedule_rows_fixed', (sp) =>
        sp
          .update(scheduleRows)
          .set({ voidedAt: sql`now()`, voidReason: 'rescheduled' })
          .where(eq(scheduleRows.id, row.id)),
      )
      const { rescheduleId } = await w.reschedule(sub, { months: 12, nextDueOn: NEXT })
      const part = (await w.rows(sub)).find((r) => r.splitFromRowId)
      for (const set of [{ rescheduleId: null }, { splitFromRowId: null }]) {
        await refused(tx, 'schedule_rows_fixed', (sp) =>
          sp
            .update(scheduleRows)
            .set(set)
            .where(eq(scheduleRows.id, part?.id ?? '')),
        )
      }
      await refused(tx, 'schedule_rows_fixed', (sp) =>
        sp.update(scheduleRows).set({ rescheduleId }).where(eq(scheduleRows.id, row.id)),
      )
    }))
})

describe('schedule_rows_rescheduled', T, () => {
  it('refuses a part row that changes its source’s label or keeps more than was paid', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const p = await w.prepare(sub, { months: 12, nextDueOn: NEXT })
      const target = await w.saleSub(sub)
      const withPart = (change: Record<string, string>) => async (sp: DbOrTx) => {
        const [r] = await sp
          .insert(scheduleReschedules)
          .values(p.values)
          .returning({ id: scheduleReschedules.id })
        const rows = p.built.rows.map((x) => (x.part ? { ...x, ...change } : x))
        await applyRescheduleRows(sp, w.seam, target, {
          rescheduleId: r?.id ?? '',
          rows,
          voidIds: p.facts.voidIds,
          moves: [],
        })
      }
      await refused(tx, 'schedule_rows_rescheduled', withPart({ label: 'Instalment 2a' }))
      await refused(tx, 'schedule_rows_rescheduled', withPart({ amount: INSTALMENT }))
      await refused(tx, 'schedule_rows_rescheduled', withPart({ dueOn: NEXT }))
    }))

  it('refuses a row naming another sale’s reschedule', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const one = await partPaid(w)
      const other = await w.partPaid('A-03', [INSTALMENT])
      const { rescheduleId } = await w.reschedule(one.sub, { months: 12, nextDueOn: NEXT })
      const [row] = await tx
        .select()
        .from(scheduleRows)
        .where(and(eq(scheduleRows.subscriptionId, other.sub), eq(scheduleRows.position, 1)))
      if (!row) throw new Error('no row')
      const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = row
      await refused(tx, 'schedule_rows_rescheduled', (sp) =>
        sp.insert(scheduleRows).values({ ...copy, position: 99, rescheduleId }),
      )
    }))
})

describe('receipt_allocations_moved', T, () => {
  it('moves an allocation once, unchanged, from a rescheduled row to its part row', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub, receiptIds } = await partPaid(w)
      // The ₦400,000.00 receipt is reversed first: its allocation stops counting and stays put.
      await w.reverse(receiptIds[2] ?? '')
      await w.reschedule(sub, { months: 12, nextDueOn: NEXT })
      const all = await w.allocations(sub)
      const moved = all.find((a) => a.movedFromAllocationId)
      const source = all.find((a) => a.id === moved?.movedFromAllocationId)
      const reversedSource = all.find((a) => a.receiptId === receiptIds[2])
      const newRow = (await w.rows(sub)).find((r) => r.rescheduleId && !r.splitFromRowId)
      if (!moved || !source || !reversedSource || !newRow) throw new Error('missing rows')
      const insert = (o: Partial<typeof receiptAllocations.$inferInsert>) => (sp: DbOrTx) =>
        sp.insert(receiptAllocations).values({
          organizationId: w.org.id,
          receiptId: source.receiptId,
          subscriptionId: sub,
          scheduleRowId: moved.scheduleRowId,
          amount: source.amount,
          currency: 'NGN',
          movedFromAllocationId: source.id,
          ...o,
        })
      // A second move of the same allocation: to the same part row, the receipt's one row each;
      // anywhere else (the trigger off, test-only), the moved-from key.
      const twice = await attempt(tx, insert({}))
      expect(isUniqueViolation(twice, 'receipt_allocations_receipt_row_unique')).toBe(true)
      const elsewhere = await attempt(tx, async (sp) => {
        await sp.execute(sql`set local session_replication_role = replica`)
        await insert({ scheduleRowId: newRow.id })(sp)
      })
      await tx.execute(sql`set local session_replication_role = origin`)
      expect(isUniqueViolation(elsewhere, 'receipt_allocations_moved_from_unique')).toBe(true)
      for (const o of [
        // A reversed receipt's allocation.
        {
          receiptId: reversedSource.receiptId,
          amount: reversedSource.amount,
          movedFromAllocationId: reversedSource.id,
        },
        // Onto a new instalment, not the part row.
        { scheduleRowId: newRow.id, movedFromAllocationId: moved.id },
        // A different amount.
        { amount: '1.00', movedFromAllocationId: moved.id },
      ]) {
        await refused(tx, 'receipt_allocations_moved', insert(o))
      }
    }))
})

describe('receipt_allocations_fit (0087: moved allocations count once)', T, () => {
  it('still refuses an over-allocated receipt, and counts a moved allocation once', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub, depositReceipt } = await partPaid(w)
      await w.reschedule(sub, { months: 12, nextDueOn: NEXT })
      const unpaid = (await w.rows(sub)).find((r) => r.rescheduleId && !r.splitFromRowId)
      const over = (sp: DbOrTx) =>
        sp.insert(receiptAllocations).values({
          organizationId: w.org.id,
          receiptId: depositReceipt,
          subscriptionId: sub,
          scheduleRowId: unpaid?.id ?? '',
          amount: '1.00',
          currency: 'NGN',
        })
      await refused(tx, 'receipt_allocations_fit', over, 'receipt_allocations_fit')
      // Every moved allocation's receipt still fits: the guards passed at the reschedule.
      const moved = await tx
        .select()
        .from(receiptAllocations)
        .where(
          and(
            eq(receiptAllocations.subscriptionId, sub),
            isNotNull(receiptAllocations.movedFromAllocationId),
          ),
        )
      expect(moved).toHaveLength(2)
    }))
})
