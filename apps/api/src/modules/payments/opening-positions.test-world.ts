import {
  addDays,
  addMonthsKeepDay,
  amountNgn,
  buildSchedule,
  type Currency,
  lagosTodayIso,
  scheduleInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { importJobs, subscriptions, units } from '@/db/schema'
import { nextNumber } from '@/lib/counters'
import { salesWorld } from '@/modules/sales/sales.test-world'
import {
  createBuyer,
  createPlanTemplate,
  createSalesRegisterJob,
  createUnits,
  createUnitType,
} from '@/test/factories'
import { createImportedSchedule } from './opening-positions'

// Imported sales without the import service (Sales slice 5 plan §8, PR 1): Victoria Gardens
// Phase 2 with a staged sales register job; each sale is written as the import's commit will
// write it (unit, buyer, active subscription with no price list, schedule by Vento's rule), all
// stamped with the job. Dates are relative to today in Lagos: sold six months ago on 24 months
// (30% deposit, the subscription date), paid to date as at 13 days ago.

export const TODAY = lagosTodayIso()
export const SOLD_ON = addMonthsKeepDay(TODAY, -6)
export const AS_AT = addDays(TODAY, -13)

type SaleOptions = {
  unit?: string
  /** An existing available unit to sell (matched by number), instead of creating one. */
  existingUnitId?: string
  contractPrice?: string
  currency?: Currency
  fxRate?: string
  months?: number
  depositPercent?: string
  /** The plan template, or null for the sale's own plan. */
  templateId?: string | null
  /** Leave an existing unit's status alone (a test moves it later). */
  keepUnitStatus?: boolean
}

export async function importedWorld(db: DbOrTx) {
  const w = await salesWorld(db)
  const type = await createUnitType(db, w.org, w.vg, { name: '3-bed terrace', sizeSqm: '180.00' })
  const plan24 = await createPlanTemplate(db, w.org, {
    name: '24 months',
    depositMinPercent: '30.00',
    maxMonths: 24,
  })
  const existing = await createUnits(db, w.org, w.vg, { type, numbers: ['A-01', 'A-02'] })
  const job = await createSalesRegisterJob(db, w.org, w.vg, { by: w.aisha.user })
  const ctx: Pick<ServiceContext, 'organizationId' | 'user'> = {
    organizationId: w.org.id,
    user: w.aisha.user,
  }
  const seam = { organizationId: w.org.id, actor: { userId: w.aisha.user.id, name: 'Aisha' } }
  let buyers = 0

  /** One imported sale, written as the import's commit will write it. */
  const sale = async (o: SaleOptions = {}) => {
    const months = o.months ?? 24
    const currency = o.currency ?? 'NGN'
    const contract = o.contractPrice ?? '85000000.00'
    const rate = o.fxRate ?? null
    const ngn = rate ? amountNgn(contract, rate) : contract
    const percent = o.depositPercent ?? (months === 0 ? '100.00' : '30.00')
    const input = scheduleInput.parse({
      contractPrice: contract,
      currency,
      ngnRate: rate,
      depositMinPercent: percent,
      maxMonths: months,
      deposit: { by: 'percent', percent },
      months,
      depositDueOn: SOLD_ON,
      charges: [],
    })
    const unitId =
      o.existingUnitId ??
      (
        await createUnits(db, w.org, w.vg, {
          type,
          numbers: [o.unit ?? `B-${String(buyers + 1).padStart(2, '0')}`],
          status: 'subscribed',
          importJobId: job.id,
        })
      ).units[0]?.id
    if (!unitId) throw new Error('no unit')
    buyers += 1
    const buyer = await createBuyer(db, w.org, {
      name: `Imported Buyer ${buyers}`,
      phone: `+23480355501${String(buyers).padStart(2, '0')}`,
      country: 'NG',
      timeZone: 'Africa/Lagos',
      importJobId: job.id,
    })
    const number = await nextNumber(db, w.org.id, 'subscription')
    const deposit = buildSchedule(input).totals?.deposit
    const [s] = await db
      .insert(subscriptions)
      .values({
        organizationId: w.org.id,
        entityId: w.victoria.id,
        projectId: w.vg.id,
        unitId,
        contactId: buyer.id,
        number,
        salesAgentUserId: w.aisha.user.id,
        subscribedOn: SOLD_ON,
        status: 'active',
        offerValidUntil: SOLD_ON,
        offerFirstUntil: SOLD_ON,
        priceListId: null,
        listPrice: ngn,
        planTemplateId: o.templateId === undefined ? plan24.id : o.templateId,
        planName: months === 0 ? 'Outright' : `${months} months`,
        planPriceChangePercent: '0.00',
        planPriceChangeAmount: '0.00',
        depositMinPercent: percent,
        planMaxMonths: months,
        depositAmount: deposit ?? contract,
        months,
        firstInstalmentOn: months === 0 ? null : addMonthsKeepDay(SOLD_ON, 1),
        contractPriceNgn: ngn,
        currency,
        contractPrice: contract,
        fxRate: rate,
        fxRateSource: rate ? 'cbn_official' : null,
        fxRateDate: rate ? SOLD_ON : null,
        activatedAt: sql`now()`,
        importJobId: job.id,
      })
      .returning()
    if (!s) throw new Error('no subscription')
    await createImportedSchedule(
      db,
      seam,
      { id: s.id, entityId: s.entityId, projectId: s.projectId, number: `SUB-${number}` },
      { ...input, firstInstalmentOn: s.firstInstalmentOn },
    )
    if (o.existingUnitId && !o.keepUnitStatus) {
      await db
        .update(units)
        .set({ status: 'subscribed' })
        .where(and(eq(units.organizationId, w.org.id), eq(units.id, o.existingUnitId)))
    }
    return { subscriptionId: s.id, unitId, contactId: buyer.id, number }
  }

  /** The job as Import leaves it: imported, Undo open for 7 days. */
  const markImported = () =>
    db
      .update(importJobs)
      .set({
        status: 'imported',
        importedAt: sql`now()`,
        importedByUserId: w.aisha.user.id,
        undoUntil: sql`now() + interval '7 days'`,
        summary: { sales: 1 },
      })
      .where(eq(importJobs.id, job.id))

  /**
   * Undo's first step: `undone` with undone_at = now() (this transaction), or, `earlier`, as a
   * transaction that committed a moment ago left it. One test transaction has one now(), so the
   * earlier stamp is written with triggers off (import_jobs_undone_now refuses it, rightly).
   */
  const markUndone = async (o: { earlier?: boolean } = {}) => {
    if (o.earlier) await db.execute(sql`set local session_replication_role = replica`)
    await db
      .update(importJobs)
      .set({
        status: 'undone',
        undoneAt: o.earlier ? sql`now() - interval '1 second'` : sql`now()`,
        undoneByUserId: w.aisha.user.id,
      })
      .where(eq(importJobs.id, job.id))
    if (o.earlier) await db.execute(sql`set local session_replication_role = origin`)
  }

  return {
    ...w,
    type,
    plan24,
    existing: existing.units,
    job,
    ctx,
    seam,
    sale,
    markImported,
    markUndone,
  }
}

export type ImportedWorld = Awaited<ReturnType<typeof importedWorld>>
