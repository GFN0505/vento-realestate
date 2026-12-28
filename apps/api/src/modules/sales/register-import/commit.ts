import {
  buildSchedule,
  type CheckedRegisterRow,
  type Currency,
  Decimal,
  type RegisterImportJob,
  type RegisterSaleValues,
  type RegisterSummary,
  scheduleInput,
  toMoneyString,
  type UnitKind,
  type UnitStatus,
  unitNumberKey,
} from '@vento/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { type ChunkOptions, eachChunk, inChunks } from '@/db/bulk'
import type { DbOrTx } from '@/db/client'
import {
  buyerKyc,
  buyerProfiles,
  contacts,
  importJobRows,
  importJobs,
  projectParcels,
  receipts,
  subscriptions,
  unitAllocations,
  units,
} from '@/db/schema'
import { nextNumbers } from '@/lib/counters'
import { conflict, isUniqueViolation } from '@/lib/errors'
import { type AuditInput, recordAudit, recordAudits } from '@/modules/audit/audit.service'
import { createdFields } from '@/modules/contacts/contact-audit'
import { lockContactKeys } from '@/modules/contacts/contact-match'
import { assertImportAvailable, assertOwnStaged, receivedRows } from '@/modules/imports/import-jobs'
import { holdCitedRates } from '@/modules/ledger/seam'
import { createImportedSchedule, importOpeningPositions } from '@/modules/payments/seam'
import {
  assertWritable,
  type ProjectRecord,
  projectTarget,
} from '@/modules/projects/project-access'
import { addRoleToContactCore, buyerAuditFields, roleLabels } from '../buyers.service'
import { salesMetadata } from '../sales-access'
import { scheduleSubOf, seamCtxOf, subscriptionTarget } from '../subscription-access'
import { insertTypes } from '../unit-types.service'
import {
  type At,
  assertAllArrived,
  assertOwnerOrAdmin,
  assertPaidAllowed,
  atOf,
  lockProjectAndJob,
  plural,
} from './access'
import { checkJobRows } from './check'
import { registerJobRow } from './summary'

// Import (plan §5, decision 0048), one transaction under the project's lock, the job's lock and
// the contact-keys lock. Every row is checked again first: anything different from what the
// person last saw is `rows_changed` and nothing is written. Then, in order: unit types chosen in
// fixes, units, buyers, active subscriptions with their schedules, opening positions (payments),
// allocations made before Vento Real Estate (their units then `allocated`), the rows rewritten
// to ids and flags with their cells emptied (NDPA), the job `imported`, and one audit event with
// counts only. Every record it creates carries the job (the stamp is accepted
// only while the job is staged, so the job moves to `imported` last). Nobody is messaged.

type Ctx = ServiceContext

/** What a row keeps once imported: ids and flags only, for the history and Undo. */
export type ImportedRowValues = {
  unitId: string | null
  unitCreated: boolean
  /** The status of a matched unit before the import. */
  unitWas: UnitStatus | null
  contactId: string | null
  contactCreated: boolean
  buyerRoleAdded: boolean
  /** The buyer's contact version as the import left it: Undo refuses once it moved (L6). */
  contactVersion: number | null
  /** A contact the file's buyer matched and the person set aside (Not the same person). */
  setAsideContactId: string | null
  subscriptionId: string | null
  /** As left by the import (after a fully paid sale completed): Undo compares against these. */
  subscriptionVersion: number | null
  subscriptionStatus: string | null
  openingReceiptId: string | null
  /** The `import` allocation it recorded (Allocated on); Undo deletes it first. */
  allocationId?: string | null
}

type Ready = CheckedRegisterRow & { status: 'ready' }

/** Rows per rewrite statement: each binds one jsonb parameter, so the bind limit never binds. */
const REWRITE_BATCH = 500

/** The types fixes chose to create, once each (first spelling and size win, as the preview showed). */
async function createTypes(tx: DbOrTx, ctx: Ctx, p: ProjectRecord, ready: readonly Ready[]) {
  const wanted = new Map<string, { name: string; kind: UnitKind; sizeSqm: string }>()
  for (const r of ready) {
    const t = r.values.unit.type
    if (!t || !('newName' in t) || r.values.unit.existing) continue
    const key = t.newName.toLowerCase()
    if (!wanted.has(key) && r.values.unit.sizeSqm) {
      wanted.set(key, { name: t.newName, kind: t.kind, sizeSqm: r.values.unit.sizeSqm })
    }
  }
  const made = await insertTypes(
    tx,
    ctx,
    p,
    [...wanted.values()].map((t) => ({ ...t, bedrooms: null })),
  )
  return new Map(made.map((t) => [t.name.toLowerCase(), t.id]))
}

/** New units (sold ones `subscribed`, others `available`), stamped; by unit number key. */
async function createUnits(
  tx: DbOrTx,
  ctx: Ctx,
  p: ProjectRecord,
  jobId: string,
  ready: readonly Ready[],
  newTypes: ReadonlyMap<string, string>,
  chunk: ChunkOptions,
): Promise<Map<string, string>> {
  const rows = ready.flatMap((r) => {
    const u = r.values.unit
    if (u.existing || !u.number || !u.type || !u.sizeSqm) return []
    const typeId = 'id' in u.type ? u.type.id : newTypes.get(u.type.newName.toLowerCase())
    if (!typeId) throw new Error('commit: a new type was not created')
    return [
      {
        organizationId: ctx.organizationId,
        projectId: p.id,
        areaId: u.areaId,
        unitTypeId: typeId,
        number: u.number,
        sizeSqm: u.sizeSqm,
        // The sale happened before Vento Real Estate: the unit starts sold (decision 0048).
        status: (r.sold ? 'subscribed' : 'available') as UnitStatus,
        createdByUserId: ctx.user.id,
        importJobId: jobId,
      },
    ]
  })
  const made = await inChunks(
    rows,
    (batch) => tx.insert(units).values(batch).returning({ id: units.id, number: units.number }),
    chunk,
  )
  return new Map(made.map((u) => [unitNumberKey(u.number), u.id]))
}

type Buyers = {
  /** By the row's buyer group (`c:<contactId>` or `n:<key>`). */
  ids: Map<string, string>
  created: Set<string>
  roleAdded: Set<string>
  matched: Set<string>
}

const buyerGroup = (r: Ready): string => {
  const b = r.values.buyer
  if (!b) throw new Error('commit: a sold row has a buyer')
  return b.match ? `c:${b.match.contactId}` : `n:${b.key}`
}

/**
 * Buyers: new people and companies (with their profile and an empty KYC, "Not collected"),
 * written in batches and stamped; a matched contact without the buyer role gains it (its details
 * never change); a matched buyer is used as is. Rows sharing a phone or email share one buyer.
 */
async function writeBuyers(
  tx: DbOrTx,
  ctx: Ctx,
  jobId: string,
  sold: readonly Ready[],
  chunk: ChunkOptions,
): Promise<{ buyers: Buyers; audits: AuditInput[] }> {
  const buyers: Buyers = {
    ids: new Map(),
    created: new Set(),
    roleAdded: new Set(),
    matched: new Set(),
  }
  const fresh = new Map<string, NonNullable<Ready['values']['buyer']>>()
  /** Matches set aside with Not the same person, by buyer group (security L3). */
  const setAside = new Map<string, { ids: Set<string>; on: Set<string> }>()
  for (const r of sold) {
    const b = r.values.buyer
    if (!b) continue
    const group = buyerGroup(r)
    if (b.match) {
      if (buyers.ids.has(group)) continue
      buyers.ids.set(group, b.match.contactId)
      buyers.matched.add(b.match.contactId)
      if (!b.match.isBuyer) {
        await addRoleToContactCore(
          tx,
          ctx,
          { contactId: b.match.contactId },
          { via: 'import', importJobId: jobId, jobId },
        )
        buyers.roleAdded.add(b.match.contactId)
      }
    } else {
      if (!fresh.has(group)) fresh.set(group, b)
      if (b.setAsideMatch) {
        const seen = setAside.get(group) ?? { ids: new Set<string>(), on: new Set<string>() }
        seen.ids.add(b.setAsideMatch.contactId)
        seen.on.add(b.setAsideMatch.via)
        setAside.set(group, seen)
      }
    }
  }
  const values = [...fresh.entries()].map(([group, b]) => {
    if (!b.name || !b.phone || !b.country) throw new Error('commit: a new buyer is complete')
    return {
      group,
      row: {
        organizationId: ctx.organizationId,
        kind: b.kind,
        name: b.name,
        phone: b.phone,
        email: b.email,
        rcNumber: b.kind === 'company' ? b.rcNumber : null,
        country: b.country,
        timeZone: b.timeZone,
        roles: ['buyer' as const],
        createdByUserId: ctx.user.id,
        importJobId: jobId,
      },
    }
  })
  const made = await inChunks(
    values.map((v) => v.row),
    (batch) =>
      tx
        .insert(contacts)
        .values(batch)
        .returning({ id: contacts.id, phoneKey: contacts.phoneKey })
        .catch((e: unknown) => {
          // An RC number taken since the check (contacts_org_rc_unique): the rows changed.
          if (isUniqueViolation(e)) throw rowsChanged()
          throw e
        }),
    chunk,
  )
  // New buyers always have a phone (the checker refuses one without), so the phone key is theirs.
  const byPhone = new Map(made.map((m) => [`n:phone:${m.phoneKey}`, m.id]))
  const audits: AuditInput[] = []
  for (const v of values) {
    const id = byPhone.get(v.group)
    if (!id) throw new Error('commit: a new buyer was not written')
    buyers.ids.set(v.group, id)
    buyers.created.add(id)
    audits.push({
      organizationId: ctx.organizationId,
      action: 'sales.buyer.created',
      actor: actorOf(ctx),
      target: { type: 'buyer', id, label: v.row.name },
      // Phone and email as "Added", never their values (NDPA).
      after: createdFields(
        buyerAuditFields({ ...v.row, address: null, city: null, rcNumber: v.row.rcNumber }),
      ),
      metadata: {
        existingContact: false,
        rolesBefore: [],
        rolesAfter: roleLabels(['buyer']),
        via: 'import',
        jobId,
      },
    })
    const aside = setAside.get(v.group)
    if (aside) {
      audits.push({
        organizationId: ctx.organizationId,
        action: 'sales.buyer.duplicate_overridden',
        actor: actorOf(ctx),
        target: { type: 'buyer', id, label: v.row.name },
        // Ids and which key matched, never the phone or email itself (as Add buyer's override).
        metadata: {
          matchedContactIds: [...aside.ids].sort(),
          matchedOn: [...aside.on].sort(),
          via: 'import',
          jobId,
        },
      })
    }
  }
  const ids = [...buyers.created]
  const profiles = ids.map((contactId) => ({
    organizationId: ctx.organizationId,
    contactId,
    createdByUserId: ctx.user.id,
    importJobId: jobId,
  }))
  await eachChunk(profiles, (batch) => tx.insert(buyerProfiles).values(batch), chunk)
  const kyc = ids.map((contactId) => ({ organizationId: ctx.organizationId, contactId }))
  await eachChunk(kyc, (batch) => tx.insert(buyerKyc).values(batch), chunk)
  return { buyers, audits }
}

function rowsChanged() {
  return conflict(
    'rows_changed',
    'Something in Vento Real Estate changed since the rows were checked. Check them again, then import.',
  )
}

/** The schedule input of an imported sale, from the import's own figures (no charges). */
function scheduleOf(sale: RegisterSaleValues) {
  return scheduleInput.parse({
    contractPrice: sale.contractPrice,
    currency: sale.currency,
    ngnRate: sale.fx?.rate ?? null,
    depositMinPercent: sale.depositMinPercent,
    maxMonths: sale.months,
    deposit: sale.deposit,
    months: sale.months,
    depositDueOn: sale.subscribedOn,
    firstInstalmentOn: sale.firstInstalmentOn,
    charges: [],
  })
}

type Sold = { row: Ready; unitId: string; contactId: string }

/**
 * Active subscriptions, numbered in file order, with no price list (list price = contract price,
 * no discount, no plan change); the deposit and the offer dates are the subscription date. The
 * importer is the sales agent (question 3). Then each one's schedule, version 1.
 */
async function writeSales(
  tx: DbOrTx,
  ctx: Ctx,
  p: ProjectRecord,
  jobId: string,
  sold: readonly Sold[],
  chunk: ChunkOptions,
): Promise<{ ids: Map<number, { id: string; number: number }>; audits: AuditInput[] }> {
  const numbers = await nextNumbers(tx, ctx.organizationId, 'subscription', sold.length)
  const planned = sold.map((s, i) => {
    const sale = s.row.values.sale
    const number = numbers[i]
    if (!sale || number === undefined) throw new Error('commit: a sold row has a sale')
    const input = scheduleOf(sale)
    const totals = buildSchedule(input).totals
    if (!totals) throw new Error('commit: a checked schedule builds')
    return { s, sale, input, totals, number }
  })
  const rows = planned.map(({ s, sale, totals, number }) => ({
    organizationId: ctx.organizationId,
    entityId: p.entityId,
    projectId: p.id,
    unitId: s.unitId,
    contactId: s.contactId,
    number,
    salesAgentUserId: ctx.user.id,
    subscribedOn: sale.subscribedOn,
    status: 'active' as const,
    offerValidUntil: sale.subscribedOn,
    offerFirstUntil: sale.subscribedOn,
    priceListId: null,
    listPrice: sale.contractPriceNgn,
    planTemplateId: sale.planTemplateId,
    planName: sale.planName,
    planPriceChangePercent: '0.00',
    planPriceChangeAmount: '0.00',
    depositMinPercent: sale.depositMinPercent,
    planMaxMonths: sale.months,
    depositAmount: totals.deposit,
    months: totals.months,
    firstInstalmentOn: totals.firstInstalmentOn,
    contractPriceNgn: sale.contractPriceNgn,
    currency: sale.currency,
    contractPrice: sale.contractPrice,
    fxRate: sale.fx?.rate ?? null,
    fxRateSource: sale.fx?.source ?? null,
    fxRateDate: sale.fx?.date ?? null,
    activatedAt: sql`now()`,
    importJobId: jobId,
  }))
  // The listed rates the sales copy stay put until this commits (decision 0077).
  await holdCitedRates(
    tx,
    ctx.organizationId,
    planned.map(({ sale }) => sale.fx && { currency: sale.currency, ...sale.fx }),
  )
  const made = await inChunks(
    rows,
    (batch) =>
      tx
        .insert(subscriptions)
        .values(batch)
        .returning({ id: subscriptions.id, number: subscriptions.number }),
    chunk,
  )
  const byNumber = new Map(made.map((m) => [m.number, m.id]))
  const seam = seamCtxOf(ctx)
  const ids = new Map<number, { id: string; number: number }>()
  const audits: AuditInput[] = []
  for (const { s, sale, input, totals, number } of planned) {
    const id = byNumber.get(number)
    if (!id) throw new Error('commit: a subscription was not written')
    ids.set(s.row.rowNumber, { id, number })
    await createImportedSchedule(
      tx,
      seam,
      scheduleSubOf({ id, entityId: p.entityId, projectId: p.id, number }),
      input,
    )
    audits.push({
      organizationId: ctx.organizationId,
      action: 'sales.subscription.created',
      actor: actorOf(ctx),
      target: subscriptionTarget({ id, number }),
      after: {
        listPrice: sale.contractPriceNgn,
        discountAmount: '0.00',
        discountBasis: 'none',
        planName: sale.planName,
        planChangePercent: '0.00',
        contractPriceNgn: sale.contractPriceNgn,
        currency: sale.currency,
        contractPrice: sale.contractPrice,
        fxRate: sale.fx?.rate ?? null,
        fxRateSource: sale.fx?.source ?? null,
        fxRateDate: sale.fx?.date ?? null,
        depositAmount: totals.deposit,
        months: totals.months,
        subscribedOn: sale.subscribedOn,
      },
      metadata: {
        ...salesMetadata(p),
        unitId: s.unitId,
        contactId: s.contactId,
        via: 'import',
        jobId,
      },
    })
  }
  return { ids, audits }
}

/** Matched available or unreleased units become sold now that their imported sale exists. */
async function sellMatchedUnits(tx: DbOrTx, ctx: Ctx, ids: readonly string[]) {
  if (ids.length === 0) return
  const moved = await tx
    .update(units)
    .set({ status: 'subscribed', updatedAt: sql`now()` })
    .where(
      and(
        eq(units.organizationId, ctx.organizationId),
        inArray(units.id, [...ids]),
        inArray(units.status, ['available', 'not_released']),
      ),
    )
    .returning({ id: units.id })
  // Under the project lock nothing else sells a unit: a miss means the check saw something else.
  if (moved.length !== ids.length) throw rowsChanged()
}

/**
 * Allocations made before Vento Real Estate (Allocated on; slice 6 question 7): source `import`,
 * no letter and no % paid (a paper allocation is taken as it is), stamped with the job so Undo
 * can remove it. Then each unit moves subscribed → allocated, which 0077 allows only once its
 * current allocation exists. Returns each allocation id by row number, and one
 * `sales.allocation.recorded` event each (ids and the date only) for the import's audit batch.
 */
async function recordAllocations(
  tx: DbOrTx,
  ctx: Ctx,
  p: ProjectRecord,
  jobId: string,
  sold: readonly Sold[],
  sales: ReadonlyMap<number, { id: string; number: number }>,
  chunk: ChunkOptions,
): Promise<{ ids: Map<number, string>; audits: AuditInput[] }> {
  const rows = sold.flatMap((s) => {
    const on = s.row.values.allocatedOn
    const sub = sales.get(s.row.rowNumber)
    if (!on) return []
    if (!sub) throw new Error('commit: an allocated row has its sale')
    return [
      {
        organizationId: ctx.organizationId,
        entityId: p.entityId,
        projectId: p.id,
        unitId: s.unitId,
        subscriptionId: sub.id,
        source: 'import' as const,
        allocatedOn: on,
        importJobId: jobId,
        allocatedByUserId: ctx.user.id,
      },
    ]
  })
  if (rows.length === 0) return { ids: new Map(), audits: [] }
  const made = await inChunks(
    rows,
    (batch) =>
      tx
        .insert(unitAllocations)
        .values(batch)
        .returning({ id: unitAllocations.id, subscriptionId: unitAllocations.subscriptionId }),
    chunk,
  )
  const unitIds = rows.map((r) => r.unitId)
  const moved = await tx
    .update(units)
    .set({ status: 'allocated', updatedAt: sql`now()` })
    .where(
      and(
        eq(units.organizationId, ctx.organizationId),
        inArray(units.id, unitIds),
        eq(units.status, 'subscribed'),
      ),
    )
    .returning({ id: units.id })
  // Every unit was made or marked sold above, under the project lock.
  if (moved.length !== unitIds.length) throw rowsChanged()
  const bySub = new Map(made.map((m) => [m.subscriptionId, m.id]))
  const ids = new Map<number, string>()
  const audits: AuditInput[] = []
  for (const [rowNumber, sub] of sales) {
    const id = bySub.get(sub.id)
    if (id) ids.set(rowNumber, id)
  }
  const subById = new Map([...sales.values()].map((x) => [x.id, x]))
  for (const r of rows) {
    const sub = subById.get(r.subscriptionId)
    if (!sub) throw new Error('commit: an allocation has its sale')
    audits.push({
      organizationId: ctx.organizationId,
      action: 'sales.allocation.recorded',
      actor: actorOf(ctx),
      target: subscriptionTarget(sub),
      metadata: {
        ...salesMetadata(p),
        subscriptionId: r.subscriptionId,
        unitId: r.unitId,
        allocatedOn: r.allocatedOn,
        jobId,
        source: 'import',
      },
    })
  }
  return { ids, audits }
}

function paidTotals(rows: readonly Ready[]): { currency: Currency; amount: string }[] {
  const by = new Map<Currency, Decimal>()
  for (const r of rows) {
    const o = r.values.opening
    if (o) by.set(o.currency, (by.get(o.currency) ?? new Decimal(0)).plus(o.amount))
  }
  return [...by.entries()].map(([currency, amount]) => ({
    currency,
    amount: toMoneyString(amount),
  }))
}

/** Every row of the job: ids and flags for ready ones, nothing for others; cells emptied. */
async function rewriteRows(
  tx: DbOrTx,
  ctx: Ctx,
  jobId: string,
  flags: ReadonlyMap<number, ImportedRowValues>,
) {
  const jobRows = and(
    eq(importJobRows.organizationId, ctx.organizationId),
    eq(importJobRows.jobId, jobId),
  )
  // NDPA: the history keeps no names, phones or emails (plan §2), and no problem text either.
  await tx
    .update(importJobRows)
    .set({
      cells: sql`'{}'::jsonb`,
      fixes: sql`'{}'::jsonb`,
      values: sql`'{}'::jsonb`,
      problems: sql`'[]'::jsonb`,
    })
    .where(jobRows)
  const entries = [...flags.entries()].map(([row_number, values]) => ({ row_number, values }))
  for (let i = 0; i < entries.length; i += REWRITE_BATCH) {
    const batch = entries.slice(i, i + REWRITE_BATCH)
    await tx.execute(sql`update import_job_rows r set values = v.values, updated_at = now()
      from jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) as v(row_number int, values jsonb)
      where r.organization_id = ${ctx.organizationId} and r.job_id = ${jobId}
        and r.row_number = v.row_number`)
  }
}

async function noLandLinked(tx: DbOrTx, ctx: Ctx, projectId: string): Promise<boolean> {
  const [link] = await tx
    .select({ id: projectParcels.parcelId })
    .from(projectParcels)
    .where(
      and(
        eq(projectParcels.organizationId, ctx.organizationId),
        eq(projectParcels.projectId, projectId),
      ),
    )
    .limit(1)
  return !link
}

/**
 * The units and contacts the last check matched, FOR SHARE in id order (units, then contacts,
 * then their buyer profiles, as a sale locks them), so none changes between the re-check and the
 * writes. Reservations, KYC saves and contact edits lock these rows for update and wait.
 */
async function lockMatched(tx: DbOrTx, ctx: Ctx, jobId: string): Promise<void> {
  const { rows } = await tx.execute<{ unit_id: string | null; contact_id: string | null }>(sql`
    select distinct values->'unit'->'existing'->>'id' as unit_id,
      values->'buyer'->'match'->>'contactId' as contact_id
    from import_job_rows
    where organization_id = ${ctx.organizationId} and job_id = ${jobId} and status = 'ready'`)
  const unitIds = [...new Set(rows.flatMap((r) => (r.unit_id ? [r.unit_id] : [])))].sort()
  const contactIds = [...new Set(rows.flatMap((r) => (r.contact_id ? [r.contact_id] : [])))].sort()
  const org = ctx.organizationId
  if (unitIds.length) {
    await tx
      .select({ id: units.id })
      .from(units)
      .where(and(eq(units.organizationId, org), inArray(units.id, unitIds)))
      .orderBy(asc(units.id))
      .for('share')
  }
  if (contactIds.length) {
    await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.organizationId, org), inArray(contacts.id, contactIds)))
      .orderBy(asc(contacts.id))
      .for('share')
    await tx
      .select({ id: buyerProfiles.id })
      .from(buyerProfiles)
      .where(
        and(eq(buyerProfiles.organizationId, org), inArray(buyerProfiles.contactId, contactIds)),
      )
      .orderBy(asc(buyerProfiles.contactId))
      .for('share')
  }
}

/** Each buyer's contact version, read after every write Import makes to them. */
async function contactVersions(
  tx: DbOrTx,
  ctx: Ctx,
  ids: readonly string[],
): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const rows = await tx
    .select({ id: contacts.id, version: contacts.version })
    .from(contacts)
    .where(and(eq(contacts.organizationId, ctx.organizationId), inArray(contacts.id, [...ids])))
  return new Map(rows.map((r) => [r.id, r.version]))
}

/** The rows' figures, written: everything Import adds, in the order the database needs. */
async function writeImport(
  tx: DbOrTx,
  ctx: Ctx,
  p: ProjectRecord,
  jobId: string,
  ready: readonly Ready[],
  at: At,
  chunk: ChunkOptions,
): Promise<{ summary: RegisterSummary; flags: Map<number, ImportedRowValues> }> {
  const newTypes = await createTypes(tx, ctx, p, ready)
  const unitIds = await createUnits(tx, ctx, p, jobId, ready, newTypes, chunk)
  const soldRows = ready.filter((r) => r.sold)
  const { buyers, audits: buyerAudits } = await writeBuyers(tx, ctx, jobId, soldRows, chunk)
  const sold: Sold[] = soldRows.map((row) => {
    const u = row.values.unit
    const unitId = u.existing?.id ?? (u.number ? unitIds.get(unitNumberKey(u.number)) : undefined)
    const contactId = buyers.ids.get(buyerGroup(row))
    if (!unitId || !contactId) throw new Error('commit: a sale has its unit and buyer')
    return { row, unitId, contactId }
  })
  const sales = await writeSales(tx, ctx, p, jobId, sold, chunk)
  const matchedUnits = sold.flatMap((s) => (s.row.values.unit.existing ? [s.unitId] : []))
  await sellMatchedUnits(tx, ctx, matchedUnits)
  const openings = soldRows.flatMap((r) => {
    const o = r.values.opening
    const sub = sales.ids.get(r.rowNumber)
    return o && sub ? [{ subscriptionId: sub.id, ...o }] : []
  })
  await importOpeningPositions(tx, ctx, jobId, openings, { today: at.today, ...chunk })
  const allocations = await recordAllocations(tx, ctx, p, jobId, sold, sales.ids, chunk)
  await recordAudits(tx, [...buyerAudits, ...sales.audits, ...allocations.audits], chunk)
  const after = await tx
    .select({
      id: subscriptions.id,
      version: subscriptions.version,
      status: subscriptions.status,
      receiptId: receipts.id,
    })
    .from(subscriptions)
    .leftJoin(
      receipts,
      and(
        eq(receipts.organizationId, subscriptions.organizationId),
        eq(receipts.subscriptionId, subscriptions.id),
        eq(receipts.kind, 'opening'),
      ),
    )
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        eq(subscriptions.importJobId, jobId),
      ),
    )
  const subById = new Map(after.map((a) => [a.id, a]))
  const versions = await contactVersions(tx, ctx, [...buyers.ids.values()])
  const flags = new Map<number, ImportedRowValues>()
  for (const r of ready) {
    const u = r.values.unit
    const sub = sales.ids.get(r.rowNumber)
    const s = sub ? subById.get(sub.id) : undefined
    const contactId = r.sold ? (buyers.ids.get(buyerGroup(r)) ?? null) : null
    const unitId =
      u.existing?.id ?? (u.number ? (unitIds.get(unitNumberKey(u.number)) ?? null) : null)
    flags.set(r.rowNumber, {
      unitId,
      unitCreated: !u.existing,
      unitWas: u.existing?.status ?? null,
      contactId,
      contactCreated: contactId !== null && buyers.created.has(contactId),
      buyerRoleAdded: contactId !== null && buyers.roleAdded.has(contactId),
      contactVersion: contactId ? (versions.get(contactId) ?? null) : null,
      setAsideContactId: r.values.buyer?.setAsideMatch?.contactId ?? null,
      subscriptionId: sub?.id ?? null,
      subscriptionVersion: s?.version ?? null,
      subscriptionStatus: s?.status ?? null,
      openingReceiptId: s?.receiptId ?? null,
      allocationId: allocations.ids.get(r.rowNumber) ?? null,
    })
  }
  const summary: RegisterSummary = {
    units: {
      new: ready.filter((r) => !r.values.unit.existing).length,
      existing: ready.filter((r) => r.values.unit.existing).length,
    },
    sales: soldRows.length,
    allocated: allocations.ids.size,
    buyers: { new: buyers.created.size, matched: buyers.matched.size },
    kycNotCollected: buyers.created.size + buyers.roleAdded.size,
    paid: paidTotals(soldRows),
    typesCreated: newTypes.size,
    noLandLinked: await noLandLinked(tx, ctx, p.id),
  }
  return { summary, flags }
}

/**
 * Import (sales.create, Owner or Admin; with paid to date, Finance create too). CONFLICT
 * `rows_changed` (nothing written), `rows_need_fixing`, `nothing_to_import`, `job_not_staged`,
 * `project_archived`.
 */
export async function commitRegisterImport(
  ctx: Ctx,
  input: { jobId: string },
  now: Date = new Date(),
  /** Tests only: a small parameter budget, so a few rows cross every chunk boundary. */
  chunk: ChunkOptions = {},
): Promise<{ job: RegisterImportJob; summary: RegisterSummary }> {
  assertImportAvailable(ctx)
  assertOwnerOrAdmin(ctx)
  return ctx.db.transaction(async (tx) => {
    const { project: p, job } = await lockProjectAndJob(tx, ctx, input.jobId)
    assertOwnStaged(job, ctx)
    assertWritable(p)
    assertPaidAllowed(ctx, job.mapping)
    assertAllArrived(await receivedRows(tx, job), job)
    // Every write that sets a contact's phone or email waits, so the matches can't move.
    await lockContactKeys(tx, ctx.organizationId)
    // What the last check matched holds still while it is checked again and written.
    await lockMatched(tx, ctx, job.id)
    const at = atOf(now, job)
    const { checked, changed } = await checkJobRows(tx, ctx, job, at, { write: false })
    if (changed > 0) throw rowsChanged()
    const needs = checked.filter((r) => r.status === 'needs_fix').length
    if (needs > 0) {
      throw conflict(
        'rows_need_fixing',
        `${plural(needs, 'row still needs', 'rows still need')} fixing. Fix or skip ${needs === 1 ? 'it' : 'them'}, then import.`,
      )
    }
    const ready = checked.filter((r): r is Ready => r.status === 'ready')
    if (ready.length === 0) {
      throw conflict('nothing_to_import', 'Every row is skipped, so there is nothing to import.')
    }
    const { summary, flags } = await writeImport(tx, ctx, p, job.id, ready, at, chunk)
    await rewriteRows(tx, ctx, job.id, flags)
    await tx
      .update(importJobs)
      .set({
        status: 'imported',
        importedAt: sql`now()`,
        importedByUserId: ctx.user.id,
        undoUntil: sql`now() + interval '168 hours'`,
        summary,
      })
      .where(and(eq(importJobs.organizationId, ctx.organizationId), eq(importJobs.id, job.id)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.import.imported',
      actor: actorOf(ctx),
      target: projectTarget(p),
      // Counts only: never a name, phone or email from the file.
      metadata: {
        ...salesMetadata(p),
        jobId: job.id,
        // The file's hash, not its name: a name can carry a person's (security L5).
        fileSha256: job.fileSha256,
        rows: { ready: ready.length, skipped: checked.length - ready.length },
        units: summary.units,
        sales: summary.sales,
        allocated: summary.allocated,
        buyers: summary.buyers,
        typesCreated: summary.typesCreated,
        paid: summary.paid,
      },
    })
    return { job: await registerJobRow(tx, ctx, p, job.id, now), summary }
  })
}
