import { and, asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  auditEvents,
  buyerKyc,
  contacts,
  importJobRows,
  importJobs,
  receipts,
  scheduleRows,
  subscriptions,
} from '@/db/schema'
import { withRollback } from '@/test/db'
import { createBuyer } from '@/test/factories'
import {
  registerWorld,
  SOLD_ON,
  soldRow,
  stage,
  tableCounts,
  unitStatuses,
  unsoldRow,
} from './register-import.test-world'

describe('importing a sales register', () => {
  it('adds units, buyers, active sales with their schedules and openings, stamped with the job', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const before = await tableCounts(tx, w.org.id)
      const jobId = await stage(c, w.vg.id, [
        soldRow(1),
        // Fully paid: the sale completes as Import records its opening.
        soldRow(2, { paidToDate: '85,000,000' }),
        { ...soldRow(3, { phone: '+44 7911 123456', buyerName: 'C. Eze' }), unitNumber: 'A-01' },
        unsoldRow(1),
      ])
      await c.sales.registerImport.check({ jobId })
      const out = await c.sales.registerImport.commit({ jobId })
      expect(out.summary).toMatchObject({
        units: { new: 3, existing: 1 },
        sales: 3,
        buyers: { new: 2, matched: 1 },
        kycNotCollected: 2,
        paid: [{ currency: 'NGN', amount: '165000000.00' }],
        typesCreated: 0,
      })
      expect(out.job).toMatchObject({ status: 'imported', canUndo: true })
      const after = await tableCounts(tx, w.org.id)
      expect(after.units - before.units).toBe(3)
      expect(after.contacts - before.contacts).toBe(2)
      expect(after.subscriptions - before.subscriptions).toBe(3)
      expect(after.receipts - before.receipts).toBe(3)
      expect(await unitStatuses(tx, w.vg.id)).toMatchObject({
        'A-01': 'subscribed',
        'A-02': 'available',
        'B-01': 'subscribed',
        'B-02': 'subscribed',
        'C-01': 'available',
      })
      const subs = await tx
        .select({
          id: subscriptions.id,
          status: subscriptions.status,
          subscribedOn: subscriptions.subscribedOn,
          priceListId: subscriptions.priceListId,
          listPrice: subscriptions.listPrice,
          contractPriceNgn: subscriptions.contractPriceNgn,
          depositAmount: subscriptions.depositAmount,
          months: subscriptions.months,
          planName: subscriptions.planName,
          salesAgentUserId: subscriptions.salesAgentUserId,
          importJobId: subscriptions.importJobId,
        })
        .from(subscriptions)
        .where(eq(subscriptions.organizationId, w.org.id))
        .orderBy(asc(subscriptions.number))
      expect(subs.map((s) => s.status)).toEqual(['active', 'completed', 'active'])
      expect(subs[0]).toMatchObject({
        subscribedOn: SOLD_ON,
        priceListId: null,
        listPrice: '85000000.00',
        contractPriceNgn: '85000000.00',
        depositAmount: '25500000.00',
        months: 24,
        planName: '24 months',
        salesAgentUserId: w.olumide.user.id,
        importJobId: jobId,
      })
      const schedule = await tx
        .select({ version: scheduleRows.version })
        .from(scheduleRows)
        .where(eq(scheduleRows.subscriptionId, subs[0]?.id ?? ''))
      expect(schedule).toHaveLength(25)
      expect(new Set(schedule.map((r) => r.version))).toEqual(new Set([1]))
      const opening = await tx
        .select({ kind: receipts.kind, amount: receipts.amount })
        .from(receipts)
        .where(eq(receipts.subscriptionId, subs[0]?.id ?? ''))
      expect(opening).toEqual([{ kind: 'opening', amount: '40000000.00' }])
      const kyc = await tx
        .select({ status: buyerKyc.status })
        .from(buyerKyc)
        .innerJoin(contacts, eq(contacts.id, buyerKyc.contactId))
        .where(eq(contacts.importJobId, jobId))
      expect(kyc.map((k) => k.status)).toEqual(['not_collected', 'not_collected'])
      // Chidi kept his own details: the file's name for him changes nothing.
      const [chidi] = await tx
        .select({ name: contacts.name })
        .from(contacts)
        .where(eq(contacts.id, w.chidi.id))
      expect(chidi?.name).toBe('Chidi Eze')
    }))

  it('keeps ids and flags on the rows, never the file’s cells, and audits counts only', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1), unsoldRow(1)])
      await c.sales.registerImport.check({ jobId })
      await c.sales.registerImport.commit({ jobId })
      const rows = await tx
        .select({
          cells: importJobRows.cells,
          values: importJobRows.values,
          problems: importJobRows.problems,
        })
        .from(importJobRows)
        .where(eq(importJobRows.jobId, jobId))
      for (const r of rows) {
        expect(r.cells).toEqual({})
        expect(r.problems).toEqual([])
        expect(JSON.stringify(r.values)).not.toMatch(/Register Buyer|0805|\+234/)
      }
      const [job] = await tx
        .select({ status: importJobs.status, undoUntil: importJobs.undoUntil })
        .from(importJobs)
        .where(eq(importJobs.id, jobId))
      expect(job?.status).toBe('imported')
      const [event] = await tx
        .select({ metadata: auditEvents.metadata, after: auditEvents.after })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.import.imported'),
          ),
        )
      expect(event?.metadata).toMatchObject({ jobId, sales: 1, units: { new: 2, existing: 0 } })
      expect(JSON.stringify(event)).not.toMatch(/Register Buyer|0805|\+234/)
    }))

  it('refuses with rows_changed when a matching contact appeared since the check', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1)])
      await c.sales.registerImport.check({ jobId })
      const before = await tableCounts(tx, w.org.id)
      await createBuyer(tx, w.org, { name: 'Kemi Ade', phone: '+2348055551001' })
      await expect(c.sales.registerImport.commit({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'rows_changed' },
      })
      const after = await tableCounts(tx, w.org.id)
      expect(after.subscriptions).toBe(before.subscriptions)
      // Checking again shows the match, and then Import goes through.
      expect((await c.sales.registerImport.check({ jobId })).buyers).toEqual({ new: 0, matched: 1 })
      await c.sales.registerImport.commit({ jobId })
    }))

  it('refuses while rows need fixing, and when every row is skipped', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1, { contractPrice: '' })])
      await c.sales.registerImport.check({ jobId })
      await expect(c.sales.registerImport.commit({ jobId })).rejects.toMatchObject({
        data: { reason: 'rows_need_fixing' },
      })
      const [row] = (await c.sales.registerImport.rows({ jobId, page: 1, pageSize: 10 })).items
      await c.sales.registerImport.fixRow({
        jobId,
        rowNumber: 2,
        version: row?.version ?? 0,
        fix: { kind: 'skip' },
      })
      await expect(c.sales.registerImport.commit({ jobId })).rejects.toMatchObject({
        data: { reason: 'nothing_to_import' },
      })
    }))

  it('imports once: a second commit is refused as the job is no longer staged', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1)])
      await c.sales.registerImport.check({ jobId })
      await c.sales.registerImport.commit({ jobId })
      await expect(c.sales.registerImport.commit({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
      })
    }))
})
