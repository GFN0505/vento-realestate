import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, contacts, importJobs, units } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createKyc, createUnits } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { dmy, registerWorld, soldRow, stage, TODAY } from './register-import.test-world'

// Sales slice 5 PR 2 review fixes (security M1, L1–L7; code review 2–4 and minors).

const needsFix = async (c: ReturnType<typeof clientAs>['client'], jobId: string) =>
  (await c.sales.registerImport.rows({ jobId, page: 1, pageSize: 10, filter: 'needs_fix' })).items

describe('sales register import review fixes', () => {
  it('refuses a sale on a matched buyer whose KYC is flagged, without naming them (M1)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await createKyc(tx, w.org, w.chidi, {
        savedBy: w.olumide.user,
        decidedBy: w.ngozi.user,
        status: 'flagged',
      })
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1, { phone: '+44 7911 123456' })])
      expect((await c.sales.registerImport.check({ jobId })).needsFix).toBe(1)
      const [row] = await needsFix(c, jobId)
      const flagged = row?.problems.find((p) => p.code === 'buyer_kyc_flagged')
      expect(flagged?.message).toMatch(/^Row 2's buyer has flagged KYC/)
      expect(flagged?.message).not.toContain('Chidi')
      await expect(c.sales.registerImport.commit({ jobId })).rejects.toMatchObject({
        data: { reason: 'rows_need_fixing' },
      })
    }))

  it('refuses at Import when the matched buyer was flagged after the check (M1)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1, { phone: '+44 7911 123456' })])
      await c.sales.registerImport.check({ jobId })
      await createKyc(tx, w.org, w.chidi, {
        savedBy: w.olumide.user,
        decidedBy: w.ngozi.user,
        status: 'flagged',
      })
      await expect(c.sales.registerImport.commit({ jobId })).rejects.toMatchObject({
        data: { reason: 'rows_changed' },
      })
    }))

  it('puts a matched unit back to not released on Undo (L1)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await createUnits(tx, w.org, w.vg, {
        type: w.type,
        numbers: ['A-03'],
        status: 'not_released',
        areaId: w.blocks.a.id,
      })
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [
        { ...soldRow(1), unitNumber: 'A-03', block: 'Block A' },
      ])
      await c.sales.registerImport.check({ jobId })
      await c.sales.registerImport.commit({ jobId })
      await c.sales.registerImport.undo({ jobId })
      const [a03] = await tx
        .select({ status: units.status })
        .from(units)
        .where(and(eq(units.projectId, w.vg.id), eq(units.number, 'A-03')))
      expect(a03?.status).toBe('not_released')
    }))

  it('shows paid to date in the history only to people with Finance view (L2)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const jobId = await stage(w.client(), w.vg.id, [soldRow(1)])
      await w.client().sales.registerImport.check({ jobId })
      await w.client().sales.registerImport.commit({ jobId })
      const list = (user: Parameters<typeof w.client>[0]) =>
        w.client(user).sales.registerImport.list({ projectId: w.vg.id, page: 1, pageSize: 10 })
      expect((await list(w.olumide.user)).items[0]?.summary?.paid).toEqual([
        { currency: 'NGN', amount: '40000000.00' },
      ])
      expect((await list(w.grace.user)).items[0]?.summary?.paid).toEqual([])
    }))

  it('limits Undo to six a minute per person (L4)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { client } = clientAs(tx, w.olumide.user, { rateLimit: true })
      const jobId = '01900000-0000-7000-8000-000000000000'
      for (let i = 0; i < 6; i++) {
        await expect(client.sales.registerImport.undo({ jobId })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
      }
      await expect(client.sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
      })
    }))

  it('audits the file by its hash, never its name (L5)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1)], {
        fileName: 'Adaeze Okonkwo sales.xlsx',
        sha: 'f'.repeat(64),
      })
      await c.sales.registerImport.check({ jobId })
      await c.sales.registerImport.commit({ jobId })
      await c.sales.registerImport.undo({ jobId })
      const events = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            sql`${auditEvents.action} in ('sales.import.imported', 'sales.import.undone')`,
          ),
        )
      expect(events).toHaveLength(2)
      for (const e of events) {
        expect(e.metadata).toMatchObject({ fileSha256: 'f'.repeat(64) })
        expect(JSON.stringify(e)).not.toContain('Adaeze')
      }
    }))

  it('refuses Undo once a buyer it added was edited (L6)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1)])
      await c.sales.registerImport.check({ jobId })
      await c.sales.registerImport.commit({ jobId })
      await tx
        .update(contacts)
        .set({ city: 'Lekki', version: sql`${contacts.version} + 1` })
        .where(eq(contacts.importJobId, jobId))
      await expect(c.sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        data: { reason: 'import_used' },
        message:
          'A buyer this import added has changed since the import, so this import can no longer be undone.',
      })
    }))

  it('refuses at Import a sale dated on the day the job was started (L7)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const yesterday = addDays(TODAY, -1)
      const jobId = await stage(c, w.vg.id, [
        soldRow(1, { subscribedOn: dmy(yesterday), paidAsAt: dmy(yesterday) }),
      ])
      await c.sales.registerImport.check({ jobId })
      // The job was started yesterday: its import day is yesterday, so this sale is too late.
      // (created_at never moves in the app; the triggers are off for this one write.)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(importJobs)
        .set({ createdAt: sql`now() - interval '1 day'` })
        .where(eq(importJobs.id, jobId))
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(c.sales.registerImport.commit({ jobId })).rejects.toMatchObject({
        data: { reason: 'rows_changed' },
      })
      await c.sales.registerImport.check({ jobId })
      const [row] = await needsFix(c, jobId)
      expect(row?.problems.map((p) => p.code)).toContain('sale_not_before_import')
      await expect(c.sales.registerImport.commit({ jobId })).rejects.toMatchObject({
        data: { reason: 'rows_need_fixing' },
      })
    }))

  it('refuses at Import a checked row resent with today’s date (L7)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1)])
      await c.sales.registerImport.check({ jobId })
      await c.sales.registerImport.addRows({
        jobId,
        rows: [
          { rowNumber: 2, cells: soldRow(1, { subscribedOn: dmy(TODAY), paidAsAt: dmy(TODAY) }) },
        ],
      })
      await expect(c.sales.registerImport.commit({ jobId })).rejects.toMatchObject({
        data: { reason: 'rows_changed' },
      })
    }))

  it('audits Not the same person with the set-aside contact’s id only (code review 2)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [
        soldRow(1, { phone: '+44 7911 123456', buyerName: 'Another Chidi' }),
      ])
      await c.sales.registerImport.check({ jobId })
      const [row] = (await c.sales.registerImport.rows({ jobId, page: 1, pageSize: 10 })).items
      await c.sales.registerImport.fixRow({
        jobId,
        rowNumber: 2,
        version: row?.version ?? 0,
        fix: { kind: 'newBuyer' },
      })
      const out = await c.sales.registerImport.commit({ jobId })
      expect(out.summary.buyers).toEqual({ new: 1, matched: 0 })
      const [event] = await tx
        .select({ metadata: auditEvents.metadata, targetId: auditEvents.targetId })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.buyer.duplicate_overridden'),
          ),
        )
      expect(event?.metadata).toEqual({
        matchedContactIds: [w.chidi.id],
        matchedOn: ['phone'],
        via: 'import',
        jobId,
      })
      expect(event?.targetId).not.toBe(w.chidi.id)
    }))

  it('adds the buyer role without filling the contact’s zone, and Undo takes it back (minors)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const [lead] = await tx
        .insert(contacts)
        .values({
          organizationId: w.org.id,
          kind: 'individual',
          name: 'Kemi Ade',
          phone: '+2348055551001',
          country: 'NG',
          roles: ['vendor'],
          createdByUserId: w.olumide.user.id,
        })
        .returning({ id: contacts.id, updatedAt: contacts.updatedAt })
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1)])
      await c.sales.registerImport.check({ jobId })
      await c.sales.registerImport.commit({ jobId })
      const [added] = await tx
        .select({ timeZone: contacts.timeZone })
        .from(contacts)
        .where(eq(contacts.id, lead?.id ?? ''))
      expect(added?.timeZone).toBeNull()
      const [roleEvent] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.action, 'sales.buyer.created'),
            eq(auditEvents.targetId, lead?.id ?? ''),
          ),
        )
      expect(roleEvent?.metadata).toMatchObject({ via: 'import', jobId })
      await c.sales.registerImport.undo({ jobId })
      const [undone] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.import.undone'),
          ),
        )
      expect(undone?.metadata).toMatchObject({
        removedUnitIds: [expect.any(String)],
        createdContactIds: [],
        roleRemovedContactIds: [lead?.id],
      })
    }))
})
