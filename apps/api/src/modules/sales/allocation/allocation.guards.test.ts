import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { salesContractVersions, salesDocuments, unitAllocations, units } from '@/db/schema'
import { isCheckViolation, isGuardViolation, isUniqueViolation } from '@/lib/errors'
import { TODAY } from '@/modules/sales/sales.test-world'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { createReadyFile } from '@/test/factories'
import { type AllocationWorld, allocationWorld, TO_FIFTY } from './allocation.test-world'

// Migration 0077 (slice 6 plan §3): the database refuses, by name, an allocated unit without a
// current allocation, an allocation on an unsold sale or of another kind of letter, a second
// current allocation, changes and deletes, and a contract version that isn't the next one with
// an attached contract file.

async function refused(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
  return tx.transaction(async (inner) => write(inner)).catch((e: unknown) => e)
}

/** A savepoint that commits its own deferred checks (SET CONSTRAINTS ALL IMMEDIATE at its end). */
async function refusedAtCommit(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
  return tx
    .transaction(async (inner) => {
      await write(inner)
      await inner.execute(sql`set constraints all immediate`)
    })
    .catch((e: unknown) => e)
}

async function allocated(w: AllocationWorld) {
  await w.pay(TO_FIFTY)
  const out = await w.allocate({ emailLetter: false })
  const [a] = await w.tx
    .select()
    .from(unitAllocations)
    .where(eq(unitAllocations.subscriptionId, w.sub))
  if (!a) throw new Error('no allocation')
  return { out, a }
}

describe('migration 0077: allocations', () => {
  it('moves a sold unit to allocated only with a current allocation', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const unitId = await w.unitId('A-02')
      const e = await refused(tx, (i) =>
        i.update(units).set({ status: 'allocated' }).where(eq(units.id, unitId)),
      )
      expect(isGuardViolation(e, 'units_status_moves')).toBe(true)
    }))

  it('refuses an allocation on an offer, or by a letter of offer', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const offer = await w.offer('A-03', w.chidi.id)
      const [lo] = await tx
        .select({ id: salesDocuments.id })
        .from(salesDocuments)
        .where(eq(salesDocuments.subscriptionId, w.sub))
      const [s] = await tx
        .execute<{ entity_id: string; project_id: string; unit_id: string }>(
          sql`select entity_id, project_id, unit_id from subscriptions where id = ${offer}`,
        )
        .then((r) => r.rows)
      const [own] = await tx
        .execute<{ entity_id: string; project_id: string; unit_id: string }>(
          sql`select entity_id, project_id, unit_id from subscriptions where id = ${w.sub}`,
        )
        .then((r) => r.rows)
      if (!s || !own || !lo) throw new Error('setup')
      const row = (sub: string, x: typeof s, o: Partial<typeof unitAllocations.$inferInsert>) => ({
        organizationId: w.org.id,
        entityId: x.entity_id,
        projectId: x.project_id,
        unitId: x.unit_id,
        subscriptionId: sub,
        source: 'letter' as const,
        allocatedOn: TODAY,
        letterDocumentId: lo.id,
        percentPaid: 60,
        thresholdPercent: 50,
        allocatedByUserId: w.grace.user.id,
        ...o,
      })
      for (const values of [row(offer, s, {}), row(w.sub, own, {})]) {
        const e = await refused(tx, (i) => i.insert(unitAllocations).values(values))
        expect(isGuardViolation(e, 'unit_allocations_flow')).toBe(true)
      }
    }))

  it('refuses a letter allocation below its threshold (check)', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const { a } = await allocated(w)
      const e = await refused(tx, (i) =>
        i
          .insert(unitAllocations)
          .values({ ...a, id: undefined, percentPaid: 40, thresholdPercent: 50, endedAt: null }),
      )
      expect(isCheckViolation(e, 'unit_allocations_letter_percent')).toBe(true)
    }))

  it('keeps one current allocation per unit, freezes it and never deletes it', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const { a } = await allocated(w)
      const again = await refused(tx, (i) =>
        i.insert(unitAllocations).values({ ...a, id: undefined }),
      )
      expect(isUniqueViolation(again)).toBe(true)
      const changed = await refused(tx, (i) =>
        i.update(unitAllocations).set({ percentPaid: 99 }).where(eq(unitAllocations.id, a.id)),
      )
      expect(isGuardViolation(changed, 'unit_allocations_flow')).toBe(true)
      const deleted = await refused(tx, (i) =>
        i.delete(unitAllocations).where(eq(unitAllocations.id, a.id)),
      )
      expect(isGuardViolation(deleted, 'unit_allocations_kept')).toBe(true)
      expect(await truncateGuardedTables(tx)).toEqual(
        expect.arrayContaining(['sales_contract_versions', 'unit_allocations']),
      )
    }))

  it('checks at commit that an ended allocation frees the unit', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const { a } = await allocated(w)
      // Slice 7 ends the sale, then the allocation and frees the unit, together; ending the
      // allocation alone fails at commit.
      await w.setSaleStatus('cancelled')
      const e = await refusedAtCommit(tx, (i) =>
        i
          .update(unitAllocations)
          .set({ endedAt: new Date(), endedReason: 'cancelled' })
          .where(eq(unitAllocations.id, a.id)),
      )
      expect(isGuardViolation(e, 'unit_allocations_unit_matches')).toBe(true)
      const both = await refusedAtCommit(tx, async (i) => {
        await i
          .update(unitAllocations)
          .set({ endedAt: new Date(), endedReason: 'cancelled' })
          .where(eq(unitAllocations.id, a.id))
        await i.update(units).set({ status: 'available' }).where(eq(units.id, a.unitId))
      })
      expect(both).toBeUndefined()
    }))

  it('ends an allocation only as its sale ends, with the same reason', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const { a } = await allocated(w)
      const end = (reason: 'cancelled' | 'defaulted') => (i: DbOrTx) =>
        i
          .update(unitAllocations)
          .set({ endedAt: new Date(), endedReason: reason })
          .where(eq(unitAllocations.id, a.id))
      // The sale is still active.
      expect(isGuardViolation(await refused(tx, end('cancelled')), 'unit_allocations_flow')).toBe(
        true,
      )
      await w.setSaleStatus('defaulted')
      expect(isGuardViolation(await refused(tx, end('cancelled')), 'unit_allocations_flow')).toBe(
        true,
      )
      const ok = await refusedAtCommit(tx, async (i) => {
        await end('defaulted')(i)
        await i.update(units).set({ status: 'available' }).where(eq(units.id, a.unitId))
      })
      expect(ok).toBeUndefined()
    }))

  it('hands over only a unit whose allocation stands', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const { a } = await allocated(w)
      const handover = (i: DbOrTx) =>
        i.update(units).set({ status: 'handed_over' }).where(eq(units.id, a.unitId))
      expect(await refused(tx, handover)).not.toBeInstanceOf(Error)
      const w2 = await allocationWorld(tx)
      const { a: b } = await allocated(w2)
      await w2.setSaleStatus('cancelled')
      const e = await refused(tx, async (i) => {
        await i
          .update(unitAllocations)
          .set({ endedAt: new Date(), endedReason: 'cancelled' })
          .where(eq(unitAllocations.id, b.id))
        await i.update(units).set({ status: 'handed_over' }).where(eq(units.id, b.unitId))
      })
      expect(isGuardViolation(e, 'units_status_moves')).toBe(true)
    }))

  it('never inserts a unit reserved, allocated or handed over', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const [u] = await tx
        .select()
        .from(units)
        .where(eq(units.id, await w.unitId('A-03')))
      if (!u) throw new Error('no unit')
      for (const status of ['reserved', 'allocated', 'handed_over'] as const) {
        const e = await refused(tx, (i) =>
          i.insert(units).values({ ...u, id: undefined, number: `Z-${status}`, status }),
        )
        expect(isGuardViolation(e, 'units_born'), status).toBe(true)
      }
      const fine = await refused(tx, (i) =>
        i.insert(units).values({ ...u, id: undefined, number: 'Z-1', status: 'available' }),
      )
      expect(fine).not.toBeInstanceOf(Error)
    }))

  it("refuses deleting an import's allocation outside that import's Undo", () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      await w.importAllocation()
      const e = await refused(tx, (i) =>
        i.delete(unitAllocations).where(eq(unitAllocations.subscriptionId, w.sub)),
      )
      expect(isGuardViolation(e, 'unit_allocations_kept')).toBe(true)
    }))

  it('caps an allocation letter at 20 versions (check)', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const { out } = await allocated(w)
      // Past the letters' own guards (they freeze a version): the check still holds.
      await tx.execute(sql`set local session_replication_role = replica`)
      const e = await refused(tx, (i) =>
        i.execute(sql`update sales_documents set version = 21 where id = ${out.letter.id}`),
      )
      await tx.execute(sql`set local session_replication_role = origin`)
      expect(isCheckViolation(e, 'sales_documents_allocation_versions')).toBe(true)
    }))

  it('refuses an allocated unit moving back to available while its allocation is current', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const { a } = await allocated(w)
      const e = await refused(tx, (i) =>
        i.update(units).set({ status: 'available' }).where(eq(units.id, a.unitId)),
      )
      expect(isGuardViolation(e, 'units_status_moves')).toBe(true)
    }))

  it("refuses a letter file of the other kind's purpose", () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const { out } = await allocated(w)
      const offerPdf = await createReadyFile(tx, w.org, {
        uploadedBy: w.grace.user,
        purpose: 'letter_of_offer_pdf',
        attached: true,
      })
      const e = await refused(tx, (i) =>
        i
          .update(salesDocuments)
          .set({
            status: 'void',
            voidedAt: new Date(),
            voidReason: 'ended',
            voidFileId: offerPdf.id,
          })
          .where(eq(salesDocuments.id, out.letter.id)),
      )
      expect(isGuardViolation(e, 'sales_documents_file_purpose')).toBe(true)
    }))
})

describe('migration 0077: signed contract versions', () => {
  async function contract(w: AllocationWorld, purpose: 'sales_contract' | 'kyc_document') {
    const file = await createReadyFile(w.tx, w.org, {
      uploadedBy: w.grace.user,
      purpose,
      pdf: true,
      attached: true,
    })
    const [s] = await w.tx
      .execute<{ entity_id: string }>(sql`select entity_id from subscriptions where id = ${w.sub}`)
      .then((r) => r.rows)
    return {
      organizationId: w.org.id,
      entityId: s?.entity_id ?? '',
      subscriptionId: w.sub,
      versionNo: 1,
      fileId: file.id,
      uploadedByUserId: w.grace.user.id,
    }
  }

  it('takes version 1, then only the next number, with an attached contract file', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const kyc = await contract(w, 'kyc_document')
      const wrongFile = await refused(tx, (i) => i.insert(salesContractVersions).values(kyc))
      expect(isGuardViolation(wrongFile, 'sales_contract_versions_flow')).toBe(true)
      await tx.insert(salesContractVersions).values(await contract(w, 'sales_contract'))
      const skipped = { ...(await contract(w, 'sales_contract')), versionNo: 3 }
      const gap = await refused(tx, (i) => i.insert(salesContractVersions).values(skipped))
      expect(isGuardViolation(gap, 'sales_contract_versions_flow')).toBe(true)
    }))

  it('only records a removal, once, and never deletes', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const [v] = await tx
        .insert(salesContractVersions)
        .values(await contract(w, 'sales_contract'))
        .returning()
      if (!v) throw new Error('no version')
      const where = and(eq(salesContractVersions.id, v.id))
      const edited = await refused(tx, (i) =>
        i.update(salesContractVersions).set({ note: 'Edited' }).where(where),
      )
      expect(isGuardViolation(edited, 'sales_contract_versions_flow')).toBe(true)
      const removal = {
        removedAt: new Date(),
        removedByUserId: w.org.owner.id,
        removedReason: 'Wrong buyer',
      }
      await tx.update(salesContractVersions).set(removal).where(where)
      const twice = await refused(tx, (i) =>
        i
          .update(salesContractVersions)
          .set({ ...removal, removedReason: 'Again' })
          .where(where),
      )
      expect(isGuardViolation(twice, 'sales_contract_versions_flow')).toBe(true)
      const deleted = await refused(tx, (i) => i.delete(salesContractVersions).where(where))
      expect(isGuardViolation(deleted, 'sales_contract_versions_flow')).toBe(true)
    }))
})
