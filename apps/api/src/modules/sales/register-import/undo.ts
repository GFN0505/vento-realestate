import {
  hasPermission,
  type RegisterImportJob,
  type RegisterSummary,
  receiptRef,
  type SalesDocumentKind,
  subscriptionRef,
} from '@vento/shared'
import { and, asc, eq, gte, inArray, isNotNull, ne, not, or, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import {
  approvalRequests,
  buyerKyc,
  buyerKycDocuments,
  buyerProfiles,
  contacts,
  importJobRows,
  importJobs,
  paymentLinks,
  paymentPageAccounts,
  paymentReminders,
  paystackCheckouts,
  priceListPrices,
  receipts,
  reservations,
  salesCalls,
  salesContractVersions,
  salesDocuments,
  scheduleReschedules,
  scheduleRows,
  subscriptionCharges,
  subscriptions,
  transferNotices,
  unitAllocations,
  units,
} from '@/db/schema'
import { conflict, forbidden, isForeignKeyViolation, notFound } from '@/lib/errors'
import { formatDate } from '@/lib/format'
import { recordAudit } from '@/modules/audit/audit.service'
import { lockContactKeys } from '@/modules/contacts/contact-match'
import { assertImportAvailable } from '@/modules/imports/import-jobs'
import { postedNaming } from '@/modules/ledger/seam'
import { undoOpeningPositions } from '@/modules/payments/seam'
import {
  assertWritable,
  type ProjectRecord,
  projectTarget,
} from '@/modules/projects/project-access'
import { LETTER_KINDS } from '../letter-kinds'
import { salesMetadata } from '../sales-access'
import { assertOwnerOrAdmin, lockProjectAndJob } from './access'
import type { ImportedRowValues } from './commit'
import { registerJobRow } from './summary'

// Undo (plan §2, §5; decision 0048), one transaction, within 7 days: removes exactly what the
// import added, as long as nothing depends on it yet. Locks in the order every sale and KYC save
// takes them, after the company's posting lock (Finance slice 2 plan §10): the project, the job,
// then the units, the buyers (contact and profile), their KYC and the subscriptions, each in id
// order. A receipt takes the company lock and the project (KEY SHARE) before its buyer and sale,
// so a receipt racing Undo waits and then finds its record gone (or Undo refused). The job is set `undone` with undone_at = now() first:
// the database allows the deletes only inside this transaction. Refusals name the record (SUB
// and unit numbers), never a person.

type Ctx = ServiceContext

/** What the import added, from its rows' ids and flags. */
type Added = {
  subs: { id: string; version: number | null; status: string | null }[]
  createdUnits: string[]
  matchedUnits: string[]
  /** Matched units that were not released before the import: they go back to not released. */
  unreleasedUnits: string[]
  createdContacts: string[]
  roleAdded: string[]
  /** Units the import sold (created sold, or matched). */
  soldUnits: string[]
  /** Every unit and contact the import touched. */
  allUnits: string[]
  allContacts: string[]
  /** Each added or role-added buyer's contact version as the import left it. */
  contactVersions: Map<string, number>
}

async function addedBy(tx: DbOrTx, ctx: Ctx, jobId: string): Promise<Added> {
  const rows = await tx
    .select({ values: importJobRows.values })
    .from(importJobRows)
    .where(
      and(eq(importJobRows.organizationId, ctx.organizationId), eq(importJobRows.jobId, jobId)),
    )
  const flags = rows
    .map((r) => r.values as Partial<ImportedRowValues>)
    .filter((v) => v.unitId !== undefined)
  const ids = (pick: (v: Partial<ImportedRowValues>) => string | null | false | undefined) =>
    [...new Set(flags.flatMap((v) => (pick(v) ? [pick(v) as string] : [])))].sort()
  const subs = flags
    .flatMap((v) =>
      v.subscriptionId
        ? [
            {
              id: v.subscriptionId,
              version: v.subscriptionVersion ?? null,
              status: v.subscriptionStatus ?? null,
            },
          ]
        : [],
    )
    .sort((a, b) => (a.id < b.id ? -1 : 1))
  const createdUnits = ids((v) => v.unitCreated && v.unitId)
  const matchedUnits = ids((v) => !v.unitCreated && v.subscriptionId && v.unitId)
  const createdContacts = ids((v) => v.contactCreated && v.contactId)
  const roleAdded = ids((v) => v.buyerRoleAdded && v.contactId)
  const contactVersions = new Map<string, number>()
  for (const v of flags) {
    if (v.contactId && typeof v.contactVersion === 'number') {
      contactVersions.set(v.contactId, v.contactVersion)
    }
  }
  return {
    contactVersions,
    unreleasedUnits: ids(
      (v) => !v.unitCreated && v.subscriptionId && v.unitWas === 'not_released' && v.unitId,
    ),
    subs,
    createdUnits,
    matchedUnits,
    createdContacts,
    roleAdded,
    soldUnits: ids((v) => v.subscriptionId && v.unitId),
    allUnits: [...new Set([...createdUnits, ...matchedUnits])].sort(),
    allContacts: [...new Set([...createdContacts, ...roleAdded])].sort(),
  }
}

const some = (ids: readonly string[]) =>
  ids.length ? [...ids] : ['00000000-0000-0000-0000-000000000000']

/** Units, buyers (contact and profile), their KYC and the subscriptions, FOR UPDATE, in order. */
async function lockAdded(tx: DbOrTx, ctx: Ctx, a: Added) {
  const org = ctx.organizationId
  if (a.allUnits.length) {
    await tx
      .select({ id: units.id })
      .from(units)
      .where(and(eq(units.organizationId, org), inArray(units.id, a.allUnits)))
      .orderBy(asc(units.id))
      .for('update')
  }
  if (a.allContacts.length) {
    // As kyc.service's lockForChange: the contact and its profile, then the KYC.
    await tx
      .select({ id: contacts.id })
      .from(contacts)
      .innerJoin(
        buyerProfiles,
        and(
          eq(buyerProfiles.organizationId, contacts.organizationId),
          eq(buyerProfiles.contactId, contacts.id),
        ),
      )
      .where(and(eq(contacts.organizationId, org), inArray(contacts.id, a.allContacts)))
      .orderBy(asc(contacts.id))
      .for('update', { of: [contacts, buyerProfiles] })
    await tx
      .select({ id: buyerKyc.id })
      .from(buyerKyc)
      .where(and(eq(buyerKyc.organizationId, org), inArray(buyerKyc.contactId, a.allContacts)))
      .orderBy(asc(buyerKyc.contactId))
      .for('update')
  }
  if (a.subs.length) {
    await tx
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.organizationId, org),
          inArray(
            subscriptions.id,
            a.subs.map((s) => s.id),
          ),
        ),
      )
      .orderBy(asc(subscriptions.id))
      .for('update')
  }
}

/** The unit is `allocated` by this import's own current `import` allocation. */
function ownAllocation(jobId: string) {
  // qualified(): in a single-table select Drizzle writes the outer columns unqualified.
  return sql`(${qualified(units.status)} = 'allocated' and exists (select 1 from ${unitAllocations} ua
    where ua.organization_id = ${qualified(units.organizationId)}
      and ua.unit_id = ${qualified(units.id)}
      and ua.source = 'import' and ua.import_job_id = ${jobId}
      and ua.ended_at is null))`
}

const USED = 'so this import can no longer be undone.'

/** "letter of offer LO-0031", "allocation letter AL-0031". */
export function letterWords(l: { kind: SalesDocumentKind; number: number }): string {
  const ref = LETTER_KINDS[l.kind].ref(l.number)
  return l.kind === 'allocation_letter' ? `allocation letter ${ref}` : `letter of offer ${ref}`
}

function used(what: string) {
  return conflict('import_used', `${what} since the import, ${USED}`)
}

/** The sale on a unit or of a buyer the import added, to name a refusal by its SUB number. */
async function subOf(tx: DbOrTx, ctx: Ctx, jobId: string, by: { contactId?: string }) {
  const [s] = await tx
    .select({ number: subscriptions.number })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        eq(subscriptions.importJobId, jobId),
        by.contactId ? eq(subscriptions.contactId, by.contactId) : undefined,
      ),
    )
    .orderBy(asc(subscriptions.number))
    .limit(1)
  return s ? subscriptionRef(s.number) : null
}

/**
 * CONFLICT `import_used`, naming the first record something depends on (plan §2): a receipt, a
 * letter, a signed contract, a reservation, saved KYC or documents, a sale that changed (ended, a reschedule, a
 * charge), a card payment started, the payment page opened (B2) or a buyer's "I've sent it"
 * (B3a), a request waiting for
 * approval, a per-unit price, a buyer's other sale or role.
 */
async function assertUnused(
  tx: DbOrTx,
  ctx: Ctx,
  job: { id: string; importedAt: Date | null },
  a: Added,
) {
  const org = ctx.organizationId
  const subIds = some(a.subs.map((s) => s.id))
  const [receipt] = await tx
    .select({ sub: subscriptions.number, number: receipts.number })
    .from(receipts)
    .innerJoin(
      subscriptions,
      and(
        eq(subscriptions.organizationId, receipts.organizationId),
        eq(subscriptions.id, receipts.subscriptionId),
      ),
    )
    .where(
      and(
        eq(receipts.organizationId, org),
        inArray(receipts.subscriptionId, subIds),
        ne(receipts.kind, 'opening'),
      ),
    )
    .orderBy(asc(subscriptions.number), asc(receipts.number))
    .limit(1)
  if (receipt) {
    const r = receipt.number ? `receipt ${receiptRef(receipt.number)}` : 'a receipt'
    throw used(`${subscriptionRef(receipt.sub)} has ${r}`)
  }
  const current = await tx
    .select({
      id: subscriptions.id,
      number: subscriptions.number,
      version: subscriptions.version,
      status: subscriptions.status,
      // qualified(): in a single-table select Drizzle writes the outer columns unqualified, and
      // inside a subquery "id" meant the inner table's own id, so these checks never matched.
      // The first letter, by kind then number, so the refusal names it (slice 6 plan §5).
      letter: sql<{ kind: SalesDocumentKind; number: number } | null>`(select json_build_object(
          'kind', d.kind, 'number', d.number) from ${salesDocuments} d
        where d.organization_id = ${qualified(subscriptions.organizationId)}
          and d.subscription_id = ${qualified(subscriptions.id)}
        order by d.kind, d.number limit 1)`,
      // A signed contract, removed versions included: they are kept for good (0077).
      contract: sql<boolean>`exists (select 1 from ${salesContractVersions} v
        where v.organization_id = ${qualified(subscriptions.organizationId)}
          and v.subscription_id = ${qualified(subscriptions.id)})`,
      charges: sql<number>`(select count(*)::int from ${subscriptionCharges} c
        where c.organization_id = ${qualified(subscriptions.organizationId)}
          and c.subscription_id = ${qualified(subscriptions.id)})`,
      // Slice 7: calls are kept for good (0079), so a sale with one can't be taken back.
      called: sql<boolean>`exists (select 1 from ${salesCalls} sc
        where sc.organization_id = ${qualified(subscriptions.organizationId)}
          and sc.subscription_id = ${qualified(subscriptions.id)})`,
      // Slice 7: reminders are kept for good (0081): the buyer was written to about this sale.
      reminded: sql<boolean>`exists (select 1 from ${paymentReminders} pr
        where pr.organization_id = ${qualified(subscriptions.organizationId)}
          and pr.subscription_id = ${qualified(subscriptions.id)})`,
      // Slice 8: a reschedule is a record and its rows keep version 1 (decision 0053).
      rescheduled: sql<boolean>`exists (select 1 from ${scheduleReschedules} rs
        where rs.organization_id = ${qualified(subscriptions.organizationId)}
          and rs.subscription_id = ${qualified(subscriptions.id)})`,
      // B2: a payment link is made for any sale a document or the sale page asks about; Undo
      // removes an unused one. A card payment started, or the page shown to someone (its shown
      // bank details are kept for good, 0137), means the buyer may have acted on it.
      cardStarted: sql<boolean>`exists (select 1 from ${paystackCheckouts} pc
        where pc.organization_id = ${qualified(subscriptions.organizationId)}
          and pc.subscription_id = ${qualified(subscriptions.id)})`,
      pageOpened: sql<boolean>`exists (select 1 from ${paymentPageAccounts} pa
        join ${paymentLinks} pl on pl.organization_id = pa.organization_id and pl.id = pa.link_id
        where pl.organization_id = ${qualified(subscriptions.organizationId)}
          and pl.subscription_id = ${qualified(subscriptions.id)})`,
      // B3a: a buyer's "I've sent it" is kept for good and points at the link.
      told: sql<boolean>`exists (select 1 from ${transferNotices} tn
        where tn.organization_id = ${qualified(subscriptions.organizationId)}
          and tn.subscription_id = ${qualified(subscriptions.id)})`,
    })
    .from(subscriptions)
    .where(and(eq(subscriptions.organizationId, org), inArray(subscriptions.id, subIds)))
    .orderBy(asc(subscriptions.number))
  const recorded = new Map(a.subs.map((s) => [s.id, s]))
  for (const s of current) {
    const ref = subscriptionRef(s.number)
    // Slice 7: an ending is kept for good (0085), with its refund; name it rather than "changed".
    if (s.status === 'cancelled') throw used(`${ref} was cancelled`)
    if (s.status === 'defaulted') throw used(`${ref} was marked as defaulted`)
    if (s.letter) throw used(`${ref} has ${letterWords(s.letter)}`)
    if (s.contract) throw used(`${ref} has a signed contract`)
    if (s.called) throw used(`${ref} has a call logged`)
    if (s.reminded) throw used(`${ref} has a reminder sent`)
    if (s.cardStarted) throw used(`A card payment was started on ${ref}`)
    if (s.told) throw used(`A buyer told ${ref}'s company they sent money`)
    if (s.pageOpened) throw used(`${ref}'s payment page was opened`)
    const was = recorded.get(s.id)
    if (s.charges > 0 || s.rescheduled || s.version !== was?.version || s.status !== was?.status) {
      throw used(`${ref} has changed`)
    }
  }
  if (current.length !== a.subs.length) throw used('A sale this import added has changed')
  await assertNoWaitingRequest(tx, ctx, a, subIds)
  await assertUnitsUnused(tx, ctx, job, a)
  await assertBuyersUnused(tx, ctx, job.id, a)
}

async function assertNoWaitingRequest(tx: DbOrTx, ctx: Ctx, a: Added, subIds: string[]) {
  const [request] = await tx
    .select({ type: approvalRequests.subjectType, id: approvalRequests.subjectId })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.organizationId, ctx.organizationId),
        eq(approvalRequests.status, 'pending'),
        or(
          inArray(approvalRequests.subjectId, subIds),
          inArray(approvalRequests.subjectId, some(a.allUnits)),
          inArray(approvalRequests.subjectId, some(a.allContacts)),
        ),
      ),
    )
    .limit(1)
  if (!request) return
  const [s] = await tx
    .select({ number: subscriptions.number })
    .from(subscriptions)
    .where(
      and(eq(subscriptions.organizationId, ctx.organizationId), eq(subscriptions.id, request.id)),
    )
  const [u] = await tx
    .select({ number: units.number })
    .from(units)
    .where(and(eq(units.organizationId, ctx.organizationId), eq(units.id, request.id)))
  const what = s ? subscriptionRef(s.number) : u ? `Unit ${u.number}` : 'A record this import added'
  throw used(`${what} has a request waiting for approval`)
}

async function assertUnitsUnused(
  tx: DbOrTx,
  ctx: Ctx,
  job: { id: string; importedAt: Date | null },
  a: Added,
) {
  if (a.allUnits.length === 0) return
  const org = ctx.organizationId
  const [held] = await tx
    .select({ number: units.number })
    .from(reservations)
    .innerJoin(
      units,
      and(eq(units.organizationId, reservations.organizationId), eq(units.id, reservations.unitId)),
    )
    .where(
      and(
        eq(reservations.organizationId, org),
        inArray(reservations.unitId, a.allUnits),
        // A matched unit may have had holds before it was imported; only later ones count.
        gte(reservations.createdAt, job.importedAt ?? new Date(0)),
      ),
    )
    .orderBy(asc(units.number))
    .limit(1)
  if (held) throw used(`Unit ${held.number} was reserved`)
  const [priced] = await tx
    .select({ number: units.number })
    .from(priceListPrices)
    .innerJoin(
      units,
      and(
        eq(units.organizationId, priceListPrices.organizationId),
        eq(units.id, priceListPrices.unitId),
      ),
    )
    .where(
      and(
        eq(priceListPrices.organizationId, org),
        inArray(priceListPrices.unitId, a.allUnits),
        // A matched unit may have had its own price before; only one gained since counts.
        gte(priceListPrices.createdAt, job.importedAt ?? new Date(0)),
      ),
    )
    .orderBy(asc(units.number))
    .limit(1)
  if (priced) throw used(`Unit ${priced.number} has its own price`)
  // A unit it sold that moved on (allocated in Vento Real Estate, archived), or a unit it added
  // sold since. Allocated by this import's own current allocation (Allocated on) is unchanged.
  const [moved] = await tx
    .select({ number: units.number })
    .from(units)
    .where(
      and(
        eq(units.organizationId, org),
        inArray(units.id, some(a.soldUnits)),
        or(
          and(ne(units.status, 'subscribed'), not(ownAllocation(job.id))),
          isNotNull(units.archivedAt),
        ),
      ),
    )
    .orderBy(asc(units.number))
    .limit(1)
  if (moved) throw used(`Unit ${moved.number} has changed`)
  const [sold] = await tx
    .select({ number: units.number })
    .from(subscriptions)
    .innerJoin(
      units,
      and(
        eq(units.organizationId, subscriptions.organizationId),
        eq(units.id, subscriptions.unitId),
      ),
    )
    .where(
      and(
        eq(subscriptions.organizationId, org),
        inArray(subscriptions.unitId, a.allUnits),
        sql`${subscriptions.importJobId} is distinct from ${job.id}`,
        gte(subscriptions.createdAt, job.importedAt ?? new Date(0)),
      ),
    )
    .orderBy(asc(units.number))
    .limit(1)
  if (sold) throw used(`Unit ${sold.number} was sold`)
}

async function assertBuyersUnused(tx: DbOrTx, ctx: Ctx, jobId: string, a: Added) {
  if (a.allContacts.length === 0) return
  const org = ctx.organizationId
  // Security L6: a buyer it added that someone edited since (a new phone, a note) stays.
  const now = await tx
    .select({ id: contacts.id, version: contacts.version })
    .from(contacts)
    .where(and(eq(contacts.organizationId, org), inArray(contacts.id, a.allContacts)))
  if (now.some((c) => a.contactVersions.has(c.id) && a.contactVersions.get(c.id) !== c.version)) {
    throw used('A buyer this import added has changed')
  }
  const [kyc] = await tx
    .select({ contactId: buyerKyc.contactId })
    .from(buyerKyc)
    .where(
      and(
        eq(buyerKyc.organizationId, org),
        inArray(buyerKyc.contactId, a.allContacts),
        or(
          ne(buyerKyc.status, 'not_collected'),
          isNotNull(buyerKyc.savedAt),
          ne(buyerKyc.version, 1),
          sql`exists (select 1 from ${buyerKycDocuments} d
            where d.organization_id = ${buyerKyc.organizationId}
              and d.contact_id = ${buyerKyc.contactId})`,
        ),
      ),
    )
    .orderBy(asc(buyerKyc.contactId))
    .limit(1)
  if (kyc) {
    const ref = await subOf(tx, ctx, jobId, { contactId: kyc.contactId })
    throw used(ref ? `KYC was saved for the buyer on ${ref}` : 'KYC was saved for a buyer it added')
  }
  const [other] = await tx
    .select({ number: subscriptions.number })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, org),
        inArray(subscriptions.contactId, a.allContacts),
        sql`${subscriptions.importJobId} is distinct from ${jobId}`,
      ),
    )
    .orderBy(asc(subscriptions.number))
    .limit(1)
  if (other) throw used(`${subscriptionRef(other.number)} was sold to a buyer this import added`)
  const [hold] = await tx
    .select({ number: units.number })
    .from(reservations)
    .innerJoin(
      units,
      and(eq(units.organizationId, reservations.organizationId), eq(units.id, reservations.unitId)),
    )
    .where(
      and(eq(reservations.organizationId, org), inArray(reservations.contactId, a.allContacts)),
    )
    .orderBy(asc(units.number))
    .limit(1)
  if (hold) throw used(`Unit ${hold.number} was reserved for a buyer this import added`)
  const [roles] = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        eq(contacts.organizationId, org),
        inArray(contacts.id, some(a.createdContacts)),
        sql`${contacts.roles} <> array['buyer']::contact_role[]`,
      ),
    )
    .limit(1)
  if (roles) throw used('A contact this import added has another role')
}

/** Deletes and restores, in the order each record's references need. */
async function removeAdded(
  tx: DbOrTx,
  ctx: Ctx,
  jobId: string,
  a: Added,
): Promise<{ allocations: { subscriptionId: string; unitId: string }[] }> {
  const org = ctx.organizationId
  const subIds = a.subs.map((s) => s.id)
  // Its own allocations first (Allocated on): the guard deletes only an `import` one while its
  // job is undoing, and a unit leaves `allocated` only once no current allocation names it.
  const allocations = await tx
    .delete(unitAllocations)
    .where(
      and(
        eq(unitAllocations.organizationId, org),
        eq(unitAllocations.importJobId, jobId),
        eq(unitAllocations.source, 'import'),
      ),
    )
    .returning({ subscriptionId: unitAllocations.subscriptionId, unitId: unitAllocations.unitId })
  // Each matched unit goes back to what it was (code review 1). Not released first, while its
  // imported sale still exists: the status guard allows that move only for an undoing import.
  if (a.unreleasedUnits.length) {
    await tx
      .update(units)
      .set({ status: 'not_released', updatedAt: sql`now()` })
      .where(
        and(
          eq(units.organizationId, org),
          inArray(units.id, a.unreleasedUnits),
          inArray(units.status, ['subscribed', 'allocated']),
        ),
      )
  }
  if (subIds.length) {
    // Version 1 only: a reschedule refused the Undo above, and the guard deletes nothing else.
    await tx
      .delete(scheduleRows)
      .where(
        and(
          eq(scheduleRows.organizationId, org),
          inArray(scheduleRows.subscriptionId, subIds),
          eq(scheduleRows.version, 1),
        ),
      )
    // An unused payment link (assertUnused refused a used one): the guard deletes it only while
    // its sale's import is undoing (0137).
    await tx
      .delete(paymentLinks)
      .where(
        and(eq(paymentLinks.organizationId, org), inArray(paymentLinks.subscriptionId, subIds)),
      )
    await tx
      .delete(subscriptions)
      .where(
        and(
          eq(subscriptions.organizationId, org),
          eq(subscriptions.importJobId, jobId),
          inArray(subscriptions.id, subIds),
        ),
      )
  }
  const wereAvailable = a.matchedUnits.filter((id) => !a.unreleasedUnits.includes(id))
  if (wereAvailable.length) {
    await tx
      .update(units)
      .set({ status: 'available', updatedAt: sql`now()` })
      .where(
        and(
          eq(units.organizationId, org),
          inArray(units.id, wereAvailable),
          inArray(units.status, ['subscribed', 'allocated']),
        ),
      )
  }
  if (a.createdUnits.length) {
    await tx
      .delete(units)
      .where(
        and(
          eq(units.organizationId, org),
          eq(units.importJobId, jobId),
          inArray(units.id, a.createdUnits),
        ),
      )
  }
  if (a.allContacts.length) {
    // KYC first (it refers to the profile), then the profile, then the contact or its role.
    await tx
      .delete(buyerKyc)
      .where(and(eq(buyerKyc.organizationId, org), inArray(buyerKyc.contactId, a.allContacts)))
    await tx
      .delete(buyerProfiles)
      .where(
        and(
          eq(buyerProfiles.organizationId, org),
          eq(buyerProfiles.importJobId, jobId),
          inArray(buyerProfiles.contactId, a.allContacts),
        ),
      )
  }
  if (a.roleAdded.length) {
    await tx
      .update(contacts)
      .set({
        roles: sql`array_remove(${contacts.roles}, 'buyer'::contact_role)`,
        version: sql`${contacts.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(contacts.organizationId, org), inArray(contacts.id, a.roleAdded)))
  }
  if (a.createdContacts.length) {
    await tx
      .delete(contacts)
      .where(
        and(
          eq(contacts.organizationId, org),
          eq(contacts.importJobId, jobId),
          inArray(contacts.id, a.createdContacts),
        ),
      )
  }
  allocations.sort((x, y) => (x.subscriptionId < y.subscriptionId ? -1 : 1))
  return { allocations }
}

/**
 * Decision 0066: journal lines name the sale and buyer without a foreign key, so nothing in the
 * database stops their delete. Asked after lockAdded (FOR UPDATE on both; the line guard takes
 * KEY SHARE, so no line can name them until this commits): only the import's own opening
 * positions may have posted, and Undo posts their mirror before it deletes them.
 */
async function assertNotPosted(tx: DbOrTx, ctx: Ctx, jobId: string, a: Added) {
  const openings = await tx
    .select({ id: receipts.id })
    .from(receipts)
    .where(
      and(
        eq(receipts.organizationId, ctx.organizationId),
        eq(receipts.importJobId, jobId),
        eq(receipts.kind, 'opening'),
      ),
    )
  const named = {
    subscriptionIds: a.subs.map((s) => s.id),
    contactIds: a.createdContacts,
  }
  const except = openings.map((o) => o.id)
  if (await postedNaming(tx, ctx.organizationId, named, except)) {
    throw used('Money on a sale it added has posted to the ledger')
  }
}

/** The job's own checks: undone already, not imported, past its 7 days, project read-only. */
function assertUndoable(
  job: { status: string; undoneAt: Date | null; undoUntil: Date | null },
  p: ProjectRecord,
  now: Date,
) {
  if (job.status === 'undone') {
    const on = job.undoneAt ? ` on ${formatDate(job.undoneAt)}` : ''
    throw conflict('already_undone', `This import was undone${on}.`)
  }
  if (job.status !== 'imported' || !job.undoUntil) throw notFound()
  if (now > job.undoUntil) {
    throw conflict('undo_expired', `Undo was available until ${formatDate(job.undoUntil)}.`)
  }
  assertWritable(p)
}

/**
 * Undo (sales.edit, Owner or Admin; with paid to date, Finance edit too). CONFLICT
 * `already_undone`, `undo_expired`, `import_used` (naming the record), `project_archived`.
 */
export async function undoRegisterImport(
  ctx: Ctx,
  input: { jobId: string },
  now: Date = new Date(),
): Promise<{ job: RegisterImportJob; summary: RegisterSummary }> {
  assertImportAvailable(ctx)
  assertOwnerOrAdmin(ctx)
  return ctx.db.transaction(async (tx) => {
    const { project: p, job } = await lockProjectAndJob(tx, ctx, input.jobId)
    // Project, job, contact keys, then units and contacts: the order Import and Add buyer take.
    await lockContactKeys(tx, ctx.organizationId)
    assertUndoable(job, p, now)
    const summary = job.summary as RegisterSummary
    if (summary.paid.length > 0 && !hasPermission(ctx.member.permissions, 'finance', 'edit')) {
      throw forbidden(
        'permission',
        'Only people who can change receipts can undo an import with paid to date.',
      )
    }
    const a = await addedBy(tx, ctx, job.id)
    await lockAdded(tx, ctx, a)
    await assertUnused(tx, ctx, job, a)
    await assertNotPosted(tx, ctx, job.id, a)
    // In SQL, never the app's clock: the guards allow the deletes only while undone_at = now().
    await tx
      .update(importJobs)
      .set({ status: 'undone', undoneAt: sql`now()`, undoneByUserId: ctx.user.id })
      .where(
        and(
          eq(importJobs.organizationId, ctx.organizationId),
          eq(importJobs.id, job.id),
          eq(importJobs.status, 'imported'),
        ),
      )
    const openings = await undoOpeningPositions(tx, ctx, job.id)
    let removed: Awaited<ReturnType<typeof removeAdded>>
    try {
      removed = await removeAdded(tx, ctx, job.id, a)
    } catch (e) {
      // Anything else that came to depend on these records (a key we don't check by name).
      if (isForeignKeyViolation(e)) throw used('Something now depends on a record it added')
      throw e
    }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.import.undone',
      actor: actorOf(ctx),
      target: projectTarget(p),
      // Counts and ids only: never a name, phone or email.
      metadata: {
        ...salesMetadata(p),
        jobId: job.id,
        // The file's hash, not its name: a name can carry a person's (security L5).
        fileSha256: job.fileSha256,
        sales: a.subs.length,
        allocationsRemoved: removed.allocations.length,
        // The import allocations it deleted, as ids (slice 6 PR 4).
        removedAllocations: removed.allocations,
        unitsRemoved: a.createdUnits.length,
        unitsReleased: a.matchedUnits.length,
        buyersRemoved: a.createdContacts.length,
        buyerRolesRemoved: a.roleAdded.length,
        openings: openings.count,
        paid: openings.totals,
        subscriptionIds: a.subs.map((s) => s.id),
        // Ids only, never a name, phone or email.
        removedUnitIds: a.createdUnits,
        createdContactIds: a.createdContacts,
        roleRemovedContactIds: a.roleAdded,
      },
    })
    return { job: await registerJobRow(tx, ctx, p, job.id, now), summary }
  })
}
