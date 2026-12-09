import {
  DISCOUNT_REASON_LABELS,
  LETTER_SNAPSHOT_VERSION,
  LETTER_TERMS_PLACEHOLDER,
  type LetterOfOfferSnapshot,
  letterOfOfferSnapshot,
  letterRef,
  PRICE_CHARGE_DUE_LABELS,
  type ScheduleRow,
  subscriptionRef,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  contacts,
  entities,
  projectLetterTerms,
  projects,
  salesDocuments,
  subscriptionCharges,
  units,
  unitTypes,
} from '@/db/schema'
import { type AuditActor, recordAudit } from '@/modules/audit/audit.service'
import { brandFor } from '@/modules/branding/brand-for'
import { paymentInstructions } from '@/modules/payments/seam'
import type { SubscriptionRecord } from './subscription-access'

// The letter of offer (slice 3 plan §2, decision 0037): its snapshot is everything the PDF
// prints, taken in the create or extend transaction, so later branding, terms or price changes
// never change an issued letter. The buyer appears by name and address only.

type Ctx = { organizationId: string; actor: AuditActor }

/** "Ikoyi, Eti-Osa, Lagos": the project's location line. */
function locationOf(p: { area: string | null; lga: string; state: string }): string {
  return [p.area, p.lga, p.state].filter(Boolean).join(', ')
}

/** "C of O granted" when every parcel the project is built on has its C of O; else null. */
async function titleStageOf(tx: DbOrTx, organizationId: string, projectId: string) {
  const { rows } = await tx.execute<{ granted: boolean }>(sql`
    select count(*) > 0 and bool_and(exists (select 1 from title_stages t
        where t.organization_id = pp.organization_id and t.parcel_id = pp.parcel_id
          and t.type = 'c_of_o' and t.status = 'granted')) as granted
    from project_parcels pp
    where pp.organization_id = ${organizationId} and pp.project_id = ${projectId}`)
  return rows[0]?.granted ? 'C of O granted' : null
}

/** The schedule rows as the letter prints them (in the plan's currency, ≈ ₦ beside a foreign one). */
function scheduleLines(rows: readonly ScheduleRow[]) {
  return rows.map((r) => ({
    label: r.label,
    dueOn: r.dueOn,
    amount: r.amount,
    amountNgn: r.currency === 'NGN' ? null : r.amountNgn,
  }))
}

/**
 * The snapshot of letter `version` of this subscription: read now, inside the caller's
 * transaction, then frozen. `rows` are the schedule's live rows (after an extension, the moved
 * deposit date).
 */
export async function letterSnapshot(
  tx: DbOrTx,
  ctx: Ctx,
  sub: SubscriptionRecord,
  letter: { number: number; version: number; issuedOn: string; issuedByName: string },
  schedule: { rows: readonly ScheduleRow[]; total: string; totalNgn: string | null },
): Promise<LetterOfOfferSnapshot> {
  const [facts] = await tx
    .select({
      projectName: projects.name,
      area: projects.area,
      lga: projects.lga,
      state: projects.state,
      companyName: entities.name,
      rcNumber: entities.rcNumber,
      tin: entities.tin,
      buyerName: contacts.name,
      buyerAddress: contacts.address,
      unitNumber: units.number,
      sizeSqm: units.sizeSqm,
      typeName: unitTypes.name,
      block: sql<string | null>`(select a.name from project_areas a
        where a.organization_id = ${units.organizationId} and a.id = ${units.areaId})`,
      organizationName: sql<string>`(select o.name from organizations o where o.id = ${sub.organizationId})`,
      terms: projectLetterTerms.body,
    })
    .from(projects)
    .innerJoin(
      entities,
      and(eq(entities.organizationId, projects.organizationId), eq(entities.id, projects.entityId)),
    )
    .innerJoin(
      units,
      and(eq(units.organizationId, projects.organizationId), eq(units.id, sub.unitId)),
    )
    .innerJoin(
      unitTypes,
      and(eq(unitTypes.organizationId, units.organizationId), eq(unitTypes.id, units.unitTypeId)),
    )
    .innerJoin(
      contacts,
      and(eq(contacts.organizationId, projects.organizationId), eq(contacts.id, sub.contactId)),
    )
    .leftJoin(
      projectLetterTerms,
      and(
        eq(projectLetterTerms.organizationId, projects.organizationId),
        eq(projectLetterTerms.projectId, projects.id),
      ),
    )
    .where(and(eq(projects.organizationId, ctx.organizationId), eq(projects.id, sub.projectId)))
  if (!facts) throw new Error('letterSnapshot: the subscription has no project')
  const brand = await brandFor(tx, ctx.organizationId, sub.entityId)
  const charges = await tx
    .select()
    .from(subscriptionCharges)
    .where(
      and(
        eq(subscriptionCharges.organizationId, ctx.organizationId),
        eq(subscriptionCharges.subscriptionId, sub.id),
      ),
    )
    .orderBy(subscriptionCharges.position)
  const deposit = schedule.rows.find((r) => r.kind === 'deposit')
  if (!deposit) throw new Error('letterSnapshot: the schedule has no deposit')
  const number = subscriptionRef(sub.number)
  const snapshot: LetterOfOfferSnapshot = {
    version: LETTER_SNAPSHOT_VERSION,
    number: letterRef(letter.number),
    letterVersion: letter.version,
    subscriptionNumber: number,
    issuedOn: letter.issuedOn,
    issuedByName: letter.issuedByName,
    brand: {
      primary: brand.colours.primary,
      onPrimary: brand.colours.onPrimary,
      accent: brand.colours.accent,
      logoFileId: brand.logoFileId,
      tagline: brand.tagline,
      contact: brand.contact
        ? {
            phone: brand.contact.phone,
            email: brand.contact.email,
            address: brand.contact.address,
            website: brand.contact.website,
          }
        : null,
    },
    company: {
      name: facts.companyName,
      rcNumber: facts.rcNumber,
      tin: facts.tin,
      organizationName: facts.organizationName,
    },
    buyer: { name: facts.buyerName, address: facts.buyerAddress },
    unit: {
      number: facts.unitNumber,
      typeName: facts.typeName,
      sizeSqm: facts.sizeSqm,
      block: facts.block,
    },
    project: { name: facts.projectName, location: locationOf(facts) },
    titleStage: await titleStageOf(tx, ctx.organizationId, sub.projectId),
    price: {
      currency: sub.currency as LetterOfOfferSnapshot['price']['currency'],
      listPrice: sub.listPrice,
      discountAmount: sub.discountAmount,
      discountReason: sub.discountReason ? DISCOUNT_REASON_LABELS[sub.discountReason] : null,
      planName: sub.planName,
      planChangePercent: sub.planPriceChangePercent,
      planChangeAmount: sub.planPriceChangeAmount,
      contractPriceNgn: sub.contractPriceNgn,
      contractPrice: sub.contractPrice,
      fx:
        sub.fxRate && sub.fxRateSource && sub.fxRateDate
          ? { rate: sub.fxRate, source: sub.fxRateSource, date: sub.fxRateDate }
          : null,
      charges: charges.map((c) => ({
        name: c.name,
        amount: c.amount,
        amountNgn: c.amountNgn,
        due: PRICE_CHARGE_DUE_LABELS[c.due],
      })),
    },
    deposit: { amount: deposit.amount, dueOn: deposit.dueOn },
    plan: { months: sub.months, firstInstalmentOn: sub.firstInstalmentOn },
    schedule: {
      rows: scheduleLines(schedule.rows),
      total: schedule.total,
      totalNgn: sub.currency === 'NGN' ? null : schedule.totalNgn,
    },
    paymentInstructions: await paymentInstructions(tx, ctx, {
      entityId: sub.entityId,
      currency: sub.currency,
      number,
    }),
    terms: facts.terms
      ? { body: facts.terms, isPlaceholder: false }
      : { body: LETTER_TERMS_PLACEHOLDER, isPlaceholder: true },
  }
  // The renderer refuses a snapshot that doesn't read; refuse it here first.
  return letterOfOfferSnapshot.parse(snapshot)
}

/**
 * Issues letter `version` (1 at create, the next at an extension, superseding the last): the row,
 * its snapshot and the audit event. The PDF is rendered after commit.
 */
export async function issueLetter(
  tx: DbOrTx,
  ctx: Ctx & { userId: string },
  sub: SubscriptionRecord,
  snapshot: LetterOfOfferSnapshot,
  letter: { number: number; version: number },
): Promise<{ id: string }> {
  if (letter.version > 1) {
    await tx
      .update(salesDocuments)
      .set({ status: 'superseded', updatedAt: sql`now()` })
      .where(
        and(
          eq(salesDocuments.organizationId, ctx.organizationId),
          eq(salesDocuments.subscriptionId, sub.id),
          eq(salesDocuments.kind, 'letter_of_offer'),
          eq(salesDocuments.status, 'issued'),
        ),
      )
  }
  const [row] = await tx
    .insert(salesDocuments)
    .values({
      organizationId: ctx.organizationId,
      subscriptionId: sub.id,
      kind: 'letter_of_offer',
      number: letter.number,
      version: letter.version,
      snapshot,
      issuedByUserId: ctx.userId,
    })
    .returning({ id: salesDocuments.id })
  if (!row) throw new Error('letter insert failed')
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.document.issued',
    actor: ctx.actor,
    target: { type: 'sales_document', id: row.id, label: letterRef(letter.number) },
    metadata: {
      projectId: sub.projectId,
      entityId: sub.entityId,
      subscriptionId: sub.id,
      number: letterRef(letter.number),
      version: letter.version,
    },
  })
  return row
}
