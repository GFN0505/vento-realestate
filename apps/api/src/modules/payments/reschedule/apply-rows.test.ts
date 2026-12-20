import { addDays, subscriptionRef } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, scheduleReschedules } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { applyRescheduleRows } from './apply-rows'
import { rescheduleFacts } from './facts'
import { INSTALMENT, rescheduleWorld } from './reschedule.test-world'

// The seam writer (Sales slice 8 plan §5, decisions 0053 and 0054): voids exactly the unpaid and
// part-paid rows, inserts the approved rows beside the paid ones (same stored version, positions
// on from the highest), moves each counted allocation of a part-paid row to its part row, and
// leaves every money figure but the dates as it was. The deferred guards run in `reschedule`.

const T = { timeout: 30_000 }
const NEXT = addDays(TODAY, 30)

const view = (r: {
  kind: string
  instalmentNumber: number | null
  subscriptionChargeId: string | null
  splitFromRowId: string | null
  label: string
  dueOn: string
  amount: string
}) => ({
  kind: r.kind,
  instalmentNumber: r.instalmentNumber,
  chargeId: r.subscriptionChargeId,
  splitFromRowId: r.splitFromRowId,
  label: r.label,
  dueOn: r.dueOn,
  amount: r.amount,
})

describe('applyRescheduleRows', T, () => {
  it('voids the unpaid rows and inserts the new ones beside the paid ones', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await w.partPaid('A-02', [INSTALMENT, INSTALMENT])
      const before = await w.moneyOf(sub)
      const { built, applied, rescheduleId } = await w.reschedule(sub, {
        months: 12,
        nextDueOn: NEXT,
      })
      expect(applied).toEqual({ voided: 22, added: 12, moved: 0 })
      const rows = await w.rows(sub)
      const added = rows.filter((r) => r.rescheduleId === rescheduleId)
      expect(added.map(view)).toEqual(
        built.rows.map((r) => ({
          kind: r.kind,
          instalmentNumber: r.instalmentNumber,
          chargeId: r.chargeId,
          splitFromRowId: r.splitFromRowId,
          label: r.label,
          dueOn: r.dueOn,
          amount: r.amount,
        })),
      )
      // One stored version; positions on from the old 25 rows.
      expect(new Set(rows.map((r) => r.version))).toEqual(new Set([1]))
      expect(added.map((r) => r.position)).toEqual(Array.from({ length: 12 }, (_, i) => 26 + i))
      expect(added[0]).toMatchObject({ label: 'Instalment 3', dueOn: NEXT })
      expect(rows.filter((r) => r.voidReason === 'rescheduled')).toHaveLength(22)
      // Deposit and instalments 1–2 stay live and paid.
      expect(rows.filter((r) => !r.voidedAt && !r.rescheduleId).map((r) => r.label)).toEqual([
        'Deposit',
        'Instalment 1',
        'Instalment 2',
      ])
      const after = await w.moneyOf(sub)
      expect(after).toMatchObject({
        contractTotal: before.contractTotal,
        received: before.received,
        balance: before.balance,
        credit: '0.00',
        percentPaid: before.percentPaid,
        depositPaid: true,
      })
      expect(after.nextDue?.dueOn).toBe(NEXT)
    }))

  it('splits a part-paid row: a paid part row with its moved allocations, one per receipt', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub, receiptIds } = await w.partPaid('A-02', [INSTALMENT, '600000.00', '400000.00'])
      const { facts, applied } = await w.reschedule(sub, { months: 12, nextDueOn: NEXT })
      expect(facts.moves.map((m) => [m.receiptId, m.amount])).toEqual([
        [receiptIds[1], '600000.00'],
        [receiptIds[2], '400000.00'],
      ])
      expect(applied).toMatchObject({ voided: 23, moved: 2 })
      const rows = await w.rows(sub)
      const source = rows.find((r) => r.label === 'Instalment 2' && r.voidedAt)
      const part = rows.find((r) => r.splitFromRowId === source?.id)
      expect(part).toMatchObject({
        label: 'Instalment 2',
        instalmentNumber: 2,
        dueOn: source?.dueOn,
        amount: '1000000.00',
        voidedAt: null,
      })
      const moved = (await w.allocations(sub)).filter((a) => a.movedFromAllocationId)
      expect(moved.map((a) => [a.receiptId, a.scheduleRowId, a.amount])).toEqual([
        [receiptIds[1], part?.id, '600000.00'],
        [receiptIds[2], part?.id, '400000.00'],
      ])
      const lines = await w.client(w.aisha.user).client.finance.receipts.get({
        id: receiptIds[1] ?? '',
      })
      expect(lines.appliedTo).toEqual([
        { scheduleRowId: part?.id, label: 'Instalment 2', amount: '600000.00', status: 'paid' },
      ])
      expect((await w.moneyOf(sub)).credit).toBe('0.00')
    }))

  it('splits a part-paid charge and carries an unpaid one: each charge still adds up', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      await w.addCharges([
        { name: 'Legal fee', amount: '500000.00', due: 'with_deposit' },
        { name: 'Survey fee', amount: '250000.00', due: 'with_last_instalment' },
      ])
      const sub = await w.offer('A-02')
      const deposit = (await w.moneyOf(sub)).depositAmount
      // The deposit, then ₦200,000.00 of the legal fee (due the same day, next by position).
      await w.pay(sub, w.total([deposit, '200000.00']))
      const before = await w.moneyOf(sub)
      const { built } = await w.reschedule(sub, { months: 6, nextDueOn: NEXT })
      const rows = (await w.rows(sub)).filter((r) => !r.voidedAt)
      const legal = rows.filter((r) => r.label === 'Legal fee')
      expect(legal.map((r) => [r.amount, r.splitFromRowId !== null])).toEqual([
        ['200000.00', true],
        ['300000.00', false],
      ])
      expect(legal[1]?.dueOn).toBe(NEXT)
      const survey = rows.filter((r) => r.label === 'Survey fee')
      expect(survey.map((r) => r.dueOn)).toEqual([built.totals?.lastDueOn])
      expect(await w.moneyOf(sub)).toMatchObject({
        contractTotal: before.contractTotal,
        balance: before.balance,
        credit: '0.00',
      })
    }))

  it('audits the void with its reason and counts, and writes nothing for another organization', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await w.partPaid('A-02', [INSTALMENT, '1000000.00'])
      const { rescheduleId } = await w.reschedule(sub, { months: 3, nextDueOn: NEXT })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.action, 'sales.schedule.voided'), eq(auditEvents.targetId, sub)))
      expect(event).toMatchObject({
        organizationId: w.org.id,
        actorName: 'Grace Umeh',
        after: { rows: 23 },
        metadata: { reason: 'rescheduled', rescheduleId, rowsAdded: 4, partRows: 1 },
      })
      const [record] = await tx
        .select()
        .from(scheduleReschedules)
        .where(eq(scheduleReschedules.id, rescheduleId))
      expect(record).toMatchObject({ fromVersion: 1, toVersion: 2, balance: expect.any(String) })
      // Another organization reads nothing of this sale through the facts.
      const other = await createOrganization(tx)
      expect(await rescheduleFacts(tx, { organizationId: other.id }, { id: sub }, TODAY)).toEqual({
        lines: [],
        voidIds: [],
        moves: [],
        received: '0.00',
        receiptSet: expect.any(String),
        revisions: { count: 0, lastOn: null },
      })
    }))

  it('refuses a row to replace that is no longer live (a caller mistake, never data)', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const s = await w.saleOf(sub)
      const facts = await rescheduleFacts(tx, w.seam, { id: sub }, TODAY)
      const paidRow = facts.lines.find((l) => l.label === 'Instalment 1')
      await expect(
        applyRescheduleRows(
          tx,
          w.seam,
          { id: sub, entityId: s.entityId, projectId: s.projectId, number: subscriptionRef(1) },
          {
            rescheduleId: '01900000-0000-7000-8000-000000000000',
            rows: [],
            voidIds: [paidRow?.id ?? '', '01900000-0000-7000-8000-000000000001'],
            moves: [],
          },
        ),
      ).rejects.toThrow(/not live/)
    }))

  it('refuses a row to replace named twice, so the rows voided always match those asked', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const s = await w.saleOf(sub)
      const facts = await rescheduleFacts(tx, w.seam, { id: sub }, TODAY)
      const first = facts.voidIds[0] ?? ''
      await expect(
        applyRescheduleRows(
          tx,
          w.seam,
          { id: sub, entityId: s.entityId, projectId: s.projectId, number: subscriptionRef(1) },
          {
            rescheduleId: '01900000-0000-7000-8000-000000000000',
            rows: [],
            voidIds: [...facts.voidIds, first],
            moves: [],
          },
        ),
      ).rejects.toThrow(/named twice/)
      expect((await w.rows(sub)).filter((r) => r.voidedAt)).toHaveLength(0)
    }))
})
