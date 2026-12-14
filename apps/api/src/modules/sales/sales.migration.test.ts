import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import { loadRules } from '@/approvals/rules'
import type { DbOrTx } from '@/db/client'
import {
  auditEvents,
  buyerKyc,
  buyerProfiles,
  contacts,
  importJobs,
  scheduleRows,
  subscriptions,
  units,
} from '@/db/schema'
import { isCheckViolation, isForeignKeyViolation, isGuardViolation } from '@/lib/errors'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { importedWorld } from '@/modules/payments/opening-positions.test-world'
import { withRollback } from '@/test/db'
import { createBuyer, createKyc, createOrganization, createUnits } from '@/test/factories'

// Migrations 0046 and 0047 (plan §3). Every test database runs 0000–0047 in one transaction
// (global-setup), so 0047's enum use as text is checked on every run. The data statement is run
// here again on the state it was written for: an organization from before Sales, with no rule.

const drizzle = resolve(import.meta.dirname, '../../../drizzle')
const read = (name: string) => readFileSync(resolve(drizzle, name), 'utf8')

const idempotent = read('0047_sales_guards.sql')
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter((s) => s.includes('-- Idempotent'))

async function run(tx: DbOrTx) {
  for (const statement of idempotent) await tx.execute(sql.raw(statement))
}

describe('migrations 0046 and 0047', () => {
  it('only add: no drop, and the parcel status enum is left for 0048', () => {
    const sales = read('0046_sales.sql')
    expect(sales).not.toMatch(/\bDROP\b/i)
    expect(sales).not.toMatch(/parcel_status/)
    expect(read('0047_sales_guards.sql')).not.toMatch(/\bDROP\b/i)
  })

  it('writes the default rule Change a price list once per organization, by System', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await run(tx)
      await run(tx)
      const rules = await loadRules(tx, org.id, 'sales.price_list.approve')
      expect(
        rules.map((r) => [r.minAmount, r.entities, r.steps.map((s) => s.map((x) => x.name))]),
      ).toEqual([[null, 'all', [['Finance']]]])
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            eq(auditEvents.action, 'approval_rule.created'),
            sql`${auditEvents.metadata}->>'migration' = '0047_sales_guards'`,
          ),
        )
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({
        actorUserId: null,
        actorName: SYSTEM_ACTOR.name,
        targetLabel: 'Change a price list',
        after: { when: 'Any amount', approvedBy: 'Finance', companies: 'All companies' },
      })
    }))

  it('gives new organizations the same rule at sign-up', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await seedDefaultRules(tx, org.id, org.ownerMemberId)
      const rules = await loadRules(tx, org.id, 'sales.price_list.approve')
      expect(rules.map((r) => [r.minAmount, r.steps.map((s) => s.map((x) => x.name))])).toEqual([
        [null, [['Finance']]],
      ])
      // Already there: the migration adds nothing more.
      await run(tx)
      expect(await loadRules(tx, org.id, 'sales.price_list.approve')).toHaveLength(1)
    }))
})

// Migrations 0071 and 0072 (Sales slice 5 plan §3, decision 0048): what an import creates carries
// its job, and is deleted only inside the transaction that undoes it.
describe('migrations 0071 and 0072: imported sales', () => {
  async function refused(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
    return tx.transaction(async (inner) => write(inner)).catch((e: unknown) => e)
  }

  /** Every delete Undo makes for one sale, in its order. */
  const undoDeletes = (s: { subscriptionId: string; unitId: string; contactId: string }) => [
    {
      guard: 'sales_history_kept' as const,
      write: (i: DbOrTx) =>
        i.delete(scheduleRows).where(eq(scheduleRows.subscriptionId, s.subscriptionId)),
    },
    {
      guard: 'sales_history_kept' as const,
      write: (i: DbOrTx) => i.delete(subscriptions).where(eq(subscriptions.id, s.subscriptionId)),
    },
    {
      guard: 'units_never_deleted' as const,
      write: (i: DbOrTx) => i.delete(units).where(eq(units.id, s.unitId)),
    },
    {
      guard: 'buyer_kyc_never_deleted' as const,
      write: (i: DbOrTx) => i.delete(buyerKyc).where(eq(buyerKyc.contactId, s.contactId)),
    },
    {
      guard: 'buyer_profiles_never_deleted' as const,
      write: (i: DbOrTx) => i.delete(buyerProfiles).where(eq(buyerProfiles.contactId, s.contactId)),
    },
    {
      guard: 'contacts_never_deleted' as const,
      write: (i: DbOrTx) => i.delete(contacts).where(eq(contacts.id, s.contactId)),
    },
  ]

  it('only replace two checks: no table or column is dropped', () => {
    const generated = read('0071_sales_import.sql')
    const drops = generated.match(/DROP [A-Z ]+ "[a-z_]+"/g) ?? []
    expect(drops).toEqual([
      'DROP CONSTRAINT "import_jobs_boq_project"',
      'DROP CONSTRAINT "receipts_kind_fields"',
    ])
    expect(generated.match(/DROP NOT NULL/g)).toHaveLength(3)
    expect(generated).not.toMatch(/DROP (TABLE|COLUMN|TYPE|INDEX)/)
    expect(read('0072_sales_import_guards.sql')).not.toMatch(/\bDROP\b/i)
  })

  it('keeps an imported sale’s records outside Undo’s transaction', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      await w.markImported()
      for (const d of undoDeletes(s)) {
        expect(isGuardViolation(await refused(tx, d.write), d.guard), d.guard).toBe(true)
      }
    }))

  it('keeps them after Undo has committed: a later transaction’s now() differs', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      await w.markImported()
      await w.markUndone({ earlier: true })
      for (const d of undoDeletes(s)) {
        expect(isGuardViolation(await refused(tx, d.write), d.guard), d.guard).toBe(true)
      }
    }))

  it('deletes exactly them inside the undoing transaction: KYC, then profile, then contact', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      const kept = await createBuyer(tx, w.org, { name: 'Kept Buyer' })
      await w.markImported()
      await w.markUndone()
      for (const d of undoDeletes(s)) await d.write(tx)
      expect(await tx.select().from(units).where(eq(units.id, s.unitId))).toEqual([])
      expect(await tx.select().from(contacts).where(eq(contacts.id, s.contactId))).toEqual([])
      // Records without the stamp keep their guard, in the same transaction.
      const other = await refused(tx, (i) => i.delete(contacts).where(eq(contacts.id, kept.id)))
      expect(isGuardViolation(other, 'contacts_never_deleted')).toBe(true)
    }))

  it('never deletes KYC that was saved, even while undoing', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      const contact = { id: s.contactId, kind: 'individual' as const }
      await createKyc(tx, w.org, contact, { savedBy: w.grace.user, status: 'pending' })
      await w.markImported()
      await w.markUndone()
      const error = await refused(tx, (i) =>
        i.delete(buyerKyc).where(eq(buyerKyc.contactId, s.contactId)),
      )
      expect(isGuardViolation(error, 'buyer_kyc_never_deleted')).toBe(true)
    }))

  it('never lets the import stamp change', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      const cases = [
        [
          (i: DbOrTx) => i.update(units).set({ importJobId: null }).where(eq(units.id, s.unitId)),
          'import_stamp_fixed',
        ],
        [
          (i: DbOrTx) =>
            i.update(contacts).set({ importJobId: null }).where(eq(contacts.id, s.contactId)),
          'import_stamp_fixed',
        ],
        [
          (i: DbOrTx) =>
            i
              .update(buyerProfiles)
              .set({ importJobId: null })
              .where(eq(buyerProfiles.contactId, s.contactId)),
          'import_stamp_fixed',
        ],
        [
          (i: DbOrTx) =>
            i
              .update(subscriptions)
              .set({ importJobId: null })
              .where(eq(subscriptions.id, s.subscriptionId)),
          'subscriptions_flow',
        ],
        [
          (i: DbOrTx) =>
            i
              .update(units)
              .set({ importJobId: w.job.id })
              .where(eq(units.id, w.existing[0]?.id ?? '')),
          'import_stamp_fixed',
        ],
      ] as const
      for (const [write, guard] of cases) {
        expect(isGuardViolation(await refused(tx, write), guard), guard).toBe(true)
      }
    }))

  it('stamps only with a sales register import being imported, and every job starts staged', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      await w.markImported()
      const late = await refused(tx, (i) =>
        createUnits(i, w.org, w.vg, { type: w.type, numbers: ['Z-01'], importJobId: w.job.id }),
      )
      expect(isGuardViolation(late, 'import_stamp_born')).toBe(true)
      const born = await refused(tx, (i) =>
        i.insert(importJobs).values({
          ...w.job,
          id: undefined,
          status: 'imported',
          importedAt: new Date(),
          importedByUserId: w.org.owner.id,
          undoUntil: new Date(Date.now() + 7 * 86_400_000),
          summary: {},
        }),
      )
      expect(isGuardViolation(born, 'import_jobs_born_staged')).toBe(true)
    }))

  it('moves an available unit to subscribed only for an imported sale', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const [a1, a2] = w.existing
      const bare = await refused(tx, (i) =>
        i
          .update(units)
          .set({ status: 'subscribed' })
          .where(eq(units.id, a1?.id ?? '')),
      )
      expect(isGuardViolation(bare, 'units_status_moves')).toBe(true)
      const s = await w.sale({ existingUnitId: a2?.id })
      const [unit] = await tx
        .select({ status: units.status })
        .from(units)
        .where(eq(units.id, s.unitId))
      expect(unit?.status).toBe('subscribed')
    }))

  it('moves a unit to subscribed for an imported sale only during its commit', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const unitId = w.existing[0]?.id ?? ''
      await w.sale({ existingUnitId: unitId, keepUnitStatus: true })
      await w.markImported()
      const late = await refused(tx, (i) =>
        i.update(units).set({ status: 'subscribed' }).where(eq(units.id, unitId)),
      )
      expect(isGuardViolation(late, 'units_status_moves')).toBe(true)
    }))

  it('undoes a sales register import only at now() and within its 7 days', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      await w.markImported()
      const stale = await refused(tx, (i) =>
        i
          .update(importJobs)
          .set({
            status: 'undone',
            undoneAt: new Date(Date.now() - 60_000),
            undoneByUserId: w.aisha.user.id,
          })
          .where(eq(importJobs.id, w.job.id)),
      )
      expect(isGuardViolation(stale, 'import_jobs_undone_now')).toBe(true)
      // Imported eight days ago: the window has closed (written with triggers off, as time passing).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(importJobs)
        .set({
          importedAt: sql`now() - interval '8 days'`,
          undoUntil: sql`now() - interval '1 day'`,
        })
        .where(eq(importJobs.id, w.job.id))
      await tx.execute(sql`set local session_replication_role = origin`)
      const late = await refused(tx, () => w.markUndone())
      expect(isGuardViolation(late, 'import_jobs_undone_now')).toBe(true)
    }))

  it('keeps a rescheduled sale’s new schedule and touched KYC, even while undoing', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      const [row] = await tx
        .select()
        .from(scheduleRows)
        .where(eq(scheduleRows.subscriptionId, s.subscriptionId))
        .limit(1)
      if (!row) throw new Error('no schedule row')
      const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = row
      await tx.insert(scheduleRows).values({ ...copy, version: 2 })
      await tx.update(buyerKyc).set({ version: 2 }).where(eq(buyerKyc.contactId, s.contactId))
      await w.markImported()
      await w.markUndone()
      const v2 = await refused(tx, (i) =>
        i
          .delete(scheduleRows)
          .where(
            and(eq(scheduleRows.subscriptionId, s.subscriptionId), eq(scheduleRows.version, 2)),
          ),
      )
      expect(isGuardViolation(v2, 'sales_history_kept')).toBe(true)
      const kyc = await refused(tx, (i) =>
        i.delete(buyerKyc).where(eq(buyerKyc.contactId, s.contactId)),
      )
      expect(isGuardViolation(kyc, 'buyer_kyc_never_deleted')).toBe(true)
    }))

  it('never lets saved KYC look never collected', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      const contact = { id: s.contactId, kind: 'individual' as const }
      await createKyc(tx, w.org, contact, { savedBy: w.grace.user, status: 'pending' })
      const error = await refused(tx, (i) =>
        i
          .update(buyerKyc)
          .set({ savedAt: null, savedByUserId: null })
          .where(eq(buyerKyc.contactId, s.contactId)),
      )
      expect(isGuardViolation(error, 'buyer_kyc_never_deleted')).toBe(true)
    }))

  it('ties an imported unit or sale to its job on the same project', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const error = await refused(tx, (i) =>
        createUnits(i, w.org, w.pv, { numbers: ['P-01'], importJobId: w.job.id }),
      )
      expect(isForeignKeyViolation(error, 'units_import_job_fk')).toBe(true)
    }))

  it('lets only an import leave out the price list or the plan template', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      const [row] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, s.subscriptionId))
      if (!row) throw new Error('no row')
      const copy = { ...row, id: undefined, number: row.number + 100, importJobId: null }
      const error = await refused(tx, (i) => i.insert(subscriptions).values(copy))
      expect(isCheckViolation(error, 'subscriptions_price_list_or_import')).toBe(true)
    }))
})
