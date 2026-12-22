import { addDays, Decimal, type RescheduleRow } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  approvalRequests,
  receiptAllocations,
  scheduleReschedules,
  scheduleRows,
  subscriptions,
} from '@/db/schema'
import { type GuardName, isGuardViolation } from '@/lib/errors'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { applyRescheduleRows } from './apply-rows'
import { INSTALMENT, type RescheduleWorld, rescheduleWorld } from './reschedule.test-world'

// More of 0087's guards (Sales slice 8 plan §3 and §8), beside reschedule.guards.test.ts: the
// request's other facts, each refusal of a moved allocation and a part row, rows that fall short
// of what was approved, a charge with no live row, and other organizations' ids.

const T = { timeout: 30_000 }
const NEXT = addDays(TODAY, 30)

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
  return e
}

const partPaid = (w: RescheduleWorld) => w.partPaid('A-02', [INSTALMENT, '600000.00', '400000.00'])

describe('schedule_reschedules_flow: the request it names', T, () => {
  it('refuses a request that is decided, on another sale, or not at its last step', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const other = await w.partPaid('A-03', [INSTALMENT])
      const { values, requestId } = await w.prepare(sub, { months: 12, nextDueOn: NEXT })
      const write =
        (change: Partial<typeof approvalRequests.$inferInsert>) => async (sp: DbOrTx) => {
          await sp.update(approvalRequests).set(change).where(eq(approvalRequests.id, requestId))
          await sp.insert(scheduleReschedules).values(values)
        }
      await refused(
        tx,
        'schedule_reschedules_flow',
        write({ status: 'approved', decidedAt: new Date() }),
      )
      await refused(tx, 'schedule_reschedules_flow', write({ subjectId: other.sub }))
      await refused(tx, 'schedule_reschedules_flow', write({ stepCount: 2 }))
      await refused(tx, 'schedule_reschedules_flow', write({ makerUserId: w.aisha.user.id }))
    }))

  it('refuses a request whose figures differ from the record: version, months, date, received, balance', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const { values, requestId } = await w.prepare(sub, { months: 12, nextDueOn: NEXT })
      const withPayload = (payload: Record<string, unknown>) => async (sp: DbOrTx) => {
        await sp.update(approvalRequests).set({ payload }).where(eq(approvalRequests.id, requestId))
        await sp.insert(scheduleReschedules).values(values)
      }
      const good = {
        fromVersion: 1,
        inputs: { months: 12, nextDueOn: NEXT },
        money: { received: values.received, balance: values.balance },
      }
      await refused(tx, 'schedule_reschedules_flow', withPayload({ ...good, fromVersion: 2 }))
      await refused(
        tx,
        'schedule_reschedules_flow',
        withPayload({ ...good, inputs: { months: 6, nextDueOn: NEXT } }),
      )
      await refused(
        tx,
        'schedule_reschedules_flow',
        withPayload({ ...good, inputs: { months: 12, nextDueOn: addDays(NEXT, 1) } }),
      )
      await refused(
        tx,
        'schedule_reschedules_flow',
        withPayload({ ...good, money: { ...good.money, received: '1.00' } }),
      )
      // A malformed figure is a refusal by name, not a cast error.
      await refused(
        tx,
        'schedule_reschedules_flow',
        withPayload({ ...good, money: { ...good.money, received: 'lots' } }),
      )
      // The balance approved is the balance recorded (review I-1), with the same shape test.
      for (const balance of [new Decimal(values.balance).plus('0.01').toFixed(2), 'all of it']) {
        await refused(
          tx,
          'schedule_reschedules_flow',
          withPayload({ ...good, money: { ...good.money, balance } }),
        )
      }
      await refused(
        tx,
        'schedule_reschedules_flow',
        withPayload({ ...good, money: { received: values.received } }),
      )
      // As asked, it is written, whatever the session's DateStyle (review m-1).
      const dmy = async (sp: DbOrTx) => {
        await sp.execute(sql`set local datestyle = 'SQL, DMY'`)
        await withPayload(good)(sp)
      }
      expect(await attempt(tx, dmy)).toBeNull()
    }))

  it('refuses a second reschedule on the same request', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const { values } = await w
        .reschedule(sub, { months: 12, nextDueOn: NEXT })
        .then(async (r) => ({
          values: await tx
            .select()
            .from(scheduleReschedules)
            .where(eq(scheduleReschedules.id, r.rescheduleId))
            .then((x) => x[0]),
        }))
      if (!values) throw new Error('no record')
      const { id: _i, createdAt: _c, updatedAt: _u, ...copy } = values
      // Same request again: its second record has the wrong from_version, and the request is used.
      const e = await attempt(tx, (sp) => sp.insert(scheduleReschedules).values(copy))
      expect(e).not.toBeNull()
    }))
})

describe('receipt_allocations_moved: every refusal', T, () => {
  async function moved(w: RescheduleWorld) {
    const { sub, receiptIds, depositReceipt } = await partPaid(w)
    await w.reschedule(sub, { months: 12, nextDueOn: NEXT })
    const all = await w.allocations(sub)
    const mv = all.find((a) => a.movedFromAllocationId)
    const source = all.find((a) => a.id === mv?.movedFromAllocationId)
    const deposit = all.find((a) => a.receiptId === depositReceipt)
    if (!mv || !source || !deposit) throw new Error('missing allocations')
    const insert = (o: Partial<typeof receiptAllocations.$inferInsert>) => (sp: DbOrTx) =>
      sp.insert(receiptAllocations).values({
        organizationId: w.org.id,
        receiptId: source.receiptId,
        subscriptionId: sub,
        scheduleRowId: mv.scheduleRowId,
        amount: source.amount,
        currency: 'NGN',
        movedFromAllocationId: source.id,
        ...o,
      })
    return { sub, receiptIds, mv, source, deposit, insert }
  }

  it('refuses a move from another receipt, another sale or another currency', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const m = await moved(w)
      const other = await w.partPaid('A-03', [INSTALMENT])
      for (const o of [
        { receiptId: m.deposit.receiptId },
        { subscriptionId: other.sub },
        { currency: 'GBP' as const },
      ]) {
        await refused(tx, 'receipt_allocations_moved', m.insert(o))
      }
    }))

  it('refuses a move whose source row was not voided as rescheduled', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const m = await moved(w)
      // The deposit's allocation sits on a live row: not a source, whatever it is moved onto.
      await refused(
        tx,
        'receipt_allocations_moved',
        m.insert({
          receiptId: m.deposit.receiptId,
          amount: m.deposit.amount,
          movedFromAllocationId: m.deposit.id,
        }),
      )
    }))

  it('refuses a move naming a source that does not exist', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const m = await moved(w)
      await refused(
        tx,
        'receipt_allocations_moved',
        m.insert({ movedFromAllocationId: '01900000-0000-7000-8000-000000000009' }),
      )
    }))

  it('refuses a move whose source belongs to another organization', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const m = await moved(w)
      const other = await createOrganization(tx)
      // Written as the other organization, pointing at this one's allocation and part row.
      await refused(tx, 'receipt_allocations_moved', m.insert({ organizationId: other.id }))
    }))
})

describe('schedule_rows_rescheduled: more refusals', T, () => {
  /** A reschedule record written in a savepoint, then `write` with its id and a live row's copy. */
  async function withRecord(
    w: RescheduleWorld,
    sub: string,
    write: (sp: DbOrTx, id: string, copy: typeof scheduleRows.$inferInsert) => Promise<unknown>,
  ) {
    const p = await w.prepare(sub, { months: 12, nextDueOn: NEXT })
    const [row] = await w.rows(sub).then((r) => r.filter((x) => !x.voidedAt && x.position > 2))
    if (!row) throw new Error('no row')
    const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = row
    return async (sp: DbOrTx) => {
      const [r] = await sp
        .insert(scheduleReschedules)
        .values(p.values)
        .returning({ id: scheduleReschedules.id })
      await write(sp, r?.id ?? '', copy)
    }
  }

  it('refuses a row at an older version than the sale’s newest', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const go = await withRecord(w, sub, (sp, id, copy) =>
        sp.insert(scheduleRows).values({ ...copy, position: 99, version: 2, rescheduleId: id }),
      )
      await refused(tx, 'schedule_rows_rescheduled', go)
    }))

  it('refuses a row on a sale that is no longer active', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const go = await withRecord(w, sub, async (sp, id, copy) => {
        await sp.execute(sql`set local session_replication_role = replica`)
        await sp
          .update(subscriptions)
          .set({ status: 'completed', completedAt: new Date() })
          .where(eq(subscriptions.id, sub))
        await sp.execute(sql`set local session_replication_role = origin`)
        await sp.insert(scheduleRows).values({ ...copy, position: 99, rescheduleId: id })
      })
      await refused(tx, 'schedule_rows_rescheduled', go)
    }))

  it('refuses a part row whose source is still live', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const live = (await w.rows(sub)).find((r) => r.label === 'Instalment 5' && !r.voidedAt)
      const go = await withRecord(w, sub, (sp, id, copy) =>
        sp.insert(scheduleRows).values({
          ...copy,
          label: live?.label ?? '',
          kind: live?.kind ?? copy.kind,
          instalmentNumber: live?.instalmentNumber ?? null,
          dueOn: live?.dueOn ?? copy.dueOn,
          amount: '1.00',
          position: 99,
          rescheduleId: id,
          splitFromRowId: live?.id ?? null,
        }),
      )
      await refused(tx, 'schedule_rows_rescheduled', go)
    }))

  it('refuses a part row of another kind or instalment number than its source', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const p = await w.prepare(sub, { months: 12, nextDueOn: NEXT })
      const target = await w.saleSub(sub)
      const withPart = (change: Partial<RescheduleRow>) => async (sp: DbOrTx) => {
        const [r] = await sp
          .insert(scheduleReschedules)
          .values(p.values)
          .returning({ id: scheduleReschedules.id })
        const rows = p.built.rows.map((x) => (x.part ? { ...x, amount: '1.00', ...change } : x))
        await applyRescheduleRows(sp, w.seam, target, {
          rescheduleId: r?.id ?? '',
          rows,
          voidIds: p.facts.voidIds,
          moves: [],
        })
      }
      await refused(tx, 'schedule_rows_rescheduled', withPart({ kind: 'charge' }))
      await refused(tx, 'schedule_rows_rescheduled', withPart({ instalmentNumber: 40 }))
    }))

  it('refuses a rescheduled row or part row written as another organization', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const other = await createOrganization(tx)
      const go = await withRecord(w, sub, (sp, id, copy) =>
        sp
          .insert(scheduleRows)
          .values({ ...copy, organizationId: other.id, position: 99, rescheduleId: id }),
      )
      await refused(tx, 'schedule_rows_rescheduled', go)
    }))
})

describe('schedule_reschedules_rows and the charge rule: rows that do not match', T, () => {
  const write = async (
    w: RescheduleWorld,
    sub: string,
    p: Awaited<ReturnType<RescheduleWorld['prepare']>>,
    rows: readonly RescheduleRow[],
  ) => {
    const target = await w.saleSub(sub)
    return async (sp: DbOrTx) => {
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
    }
  }

  it('refuses fewer rows than were approved, and rows that do not add up to the balance', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const p = await w.prepare(sub, { months: 12, nextDueOn: NEXT })
      const fewer = p.built.rows.slice(0, -1)
      await refused(
        tx,
        'schedule_reschedules_rows',
        await write(w, sub, p, fewer),
        'schedule_reschedules_rows',
      )
      const bumped = p.built.rows.map((r) =>
        !r.part && r.kind === 'instalment' && r.dueOn === NEXT
          ? { ...r, amount: w.total([r.amount, '1.00']) }
          : r,
      )
      await refused(
        tx,
        'schedule_reschedules_rows',
        await write(w, sub, p, bumped),
        'schedule_reschedules_rows',
      )
    }))

  it('refuses a charge left with no live row, even when the total still holds', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      await w.addCharges([{ name: 'Legal fee', amount: '500000.00', due: 'with_last_instalment' }])
      const sub = await w.offer('A-02')
      await w.pay(sub, (await w.moneyOf(sub)).depositAmount)
      const p = await w.prepare(sub, { months: 6, nextDueOn: NEXT })
      // The fee's rows dropped and their money put on the first new instalment: same total.
      const kept = p.built.rows.filter((r) => r.label !== 'Legal fee')
      const gone = p.built.rows.length - kept.length
      expect(gone).toBeGreaterThan(0)
      const rows = kept.map((r) =>
        r.kind === 'instalment' && r.dueOn === NEXT
          ? { ...r, amount: w.total([r.amount, '500000.00']) }
          : r,
      )
      const e = await refused(
        tx,
        'schedule_rows_balance',
        await write(w, sub, p, rows),
        'schedule_rows_balance',
      )
      expect(String((e as { cause?: unknown }).cause)).toMatch(/a charge's live rows/)
    }))
})

describe('isolation of the reschedule tables', T, () => {
  it('writes nothing for a reschedule that names another organization’s sale', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await partPaid(w)
      const { values } = await w.prepare(sub, { months: 12, nextDueOn: NEXT })
      const other = await createOrganization(tx)
      const e = await attempt(tx, (sp) =>
        sp.insert(scheduleReschedules).values({ ...values, organizationId: other.id }),
      )
      expect(e).not.toBeNull()
      const rows = await tx
        .select()
        .from(scheduleReschedules)
        .where(and(eq(scheduleReschedules.subscriptionId, sub)))
      expect(rows).toHaveLength(0)
    }))
})
