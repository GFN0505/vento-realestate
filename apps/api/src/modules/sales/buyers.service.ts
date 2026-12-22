import {
  type BuyerRow,
  CONTACT_KIND_LABELS,
  CONTACT_ROLE_LABELS,
  type ContactDetail,
  type ContactKind,
  type ContactRole,
  type createBuyerInput,
  type DuplicateOverride,
  isVendorRole,
  type KEPT_FIELDS,
  type newBuyerInput,
  segmentLabel,
  segmentOf,
  type updateBuyerInput,
  type useExistingBuyerInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { buyerKyc, buyerProfiles, contacts, vendorProfiles } from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { changedFields, createdFields } from '@/modules/contacts/contact-audit'
import { contactChangedBy } from '@/modules/contacts/contact-changed-by'
import { sharedFieldsLocked, visibleRoles } from '@/modules/contacts/contact-edit-rights'
import {
  assertNoDuplicate,
  type ContactMatchList,
  findMatches,
  lockContactKeys,
} from '@/modules/contacts/contact-match'
import {
  assertRcFree,
  assertVendorNameFree,
  lockVendorNames,
  rcRace,
} from '@/modules/projects/vendors-access'
import {
  type BuyerRecord,
  buyerArchivedConflict,
  buyerTarget,
  loadBuyer,
  timeZoneFor,
} from './buyer-access'
import { buyerRow } from './buyers-read'
import { contactDetail } from './contacts-read'

// Buyers (Sales slice 2 plan §2, §5): the buyer role on a contact, its profile and an empty KYC
// record, written together. Every change is audited on the buyer; phone, email and address only
// as "Added", "Changed" or "Removed" (NDPA). The duplicate check runs again here under the
// contact-keys lock, whatever the sheet did.

type Kept = (typeof KEPT_FIELDS)[number]

/** The buyer as the audit log reads it: labels for kind and segment, never codes. */
export function buyerAuditFields(b: {
  name: string
  kind: ContactKind
  phone: string | null
  email: string | null
  address: string | null
  rcNumber: string | null
  country: string | null
  city: string | null
  timeZone: string | null
}) {
  return {
    name: b.name,
    kind: CONTACT_KIND_LABELS[b.kind],
    country: b.country,
    segment: segmentLabel(segmentOf(b.country)),
    city: b.city,
    timeZone: b.timeZone,
    rcNumber: b.rcNumber,
    phone: b.phone,
    email: b.email,
    address: b.address,
  }
}

export const roleLabels = (roles: readonly ContactRole[]) =>
  roles.map((r) => CONTACT_ROLE_LABELS[r])

/**
 * The profile and its empty KYC record: every buyer has both from the start. A sales register
 * import stamps the profile, so its Undo can remove it (decision 0048).
 */
async function addBuyerRole(
  tx: DbOrTx,
  ctx: ServiceContext,
  contactId: string,
  importJobId: string | null = null,
): Promise<void> {
  await tx.insert(buyerProfiles).values({
    organizationId: ctx.organizationId,
    contactId,
    createdByUserId: ctx.user.id,
    importJobId,
  })
  await tx.insert(buyerKyc).values({ organizationId: ctx.organizationId, contactId })
}

/** A shared detail changed: an open vendor sheet on the same contact must go stale too. */
async function bumpVendorVersion(tx: DbOrTx, ctx: ServiceContext, contactId: string) {
  await tx
    .update(vendorProfiles)
    .set({ version: sql`${vendorProfiles.version} + 1` })
    .where(
      and(
        eq(vendorProfiles.organizationId, ctx.organizationId),
        eq(vendorProfiles.contactId, contactId),
      ),
    )
}

async function auditOverride(
  tx: DbOrTx,
  ctx: ServiceContext,
  buyer: { id: string; name: string },
  matches: ContactMatchList,
  override: DuplicateOverride | undefined,
) {
  if (!override || matches.length === 0) return
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.buyer.duplicate_overridden',
    actor: actorOf(ctx),
    target: buyerTarget(buyer),
    // Ids and which key matched, never the phone or email itself.
    metadata: {
      reason: override.reason,
      matchedContactIds: matches.map((m) => m.id),
      matchedOn: [...new Set(matches.flatMap((m) => m.matchedOn))],
    },
  })
}

/**
 * Add buyer (sales.create): a new contact, or the buyer role on an existing one. CONFLICT
 * `possible_duplicate`, `already_buyer`, `rc_number_taken`; BAD_REQUEST `time_zone_needed`,
 * `phone_invalid`, `country_needed`.
 */
export async function createBuyer(
  ctx: ServiceContext,
  input: z.output<typeof createBuyerInput>,
): Promise<ContactDetail & { kept: Kept[] }> {
  return 'contactId' in input ? addRoleToContact(ctx, input) : createNew(ctx, input)
}

async function createNew(
  ctx: ServiceContext,
  input: z.output<typeof newBuyerInput>,
): Promise<ContactDetail & { kept: Kept[] }> {
  return ctx.db.transaction(async (tx) => {
    await lockContactKeys(tx, ctx.organizationId)
    const buyer = await createBuyerCore(tx, ctx, input)
    return { ...(await contactDetail(tx, ctx, buyer.id)), kept: [] }
  })
}

/** Where a buyer came from, for the trail (`metadata.via`): the sheet, or an application. */
export type BuyerVia = {
  via?: 'application' | 'import'
  /** The sales register import that added the buyer, for the trail. */
  jobId?: string
}

/**
 * A new contact with the buyer role, its profile and empty KYC, audited, in the caller's
 * transaction (the sheet's Add buyer and an application's Accept). The caller holds the
 * contact-keys lock: the duplicate check runs here again under it. CONFLICT
 * `possible_duplicate`, `rc_number_taken`; BAD_REQUEST `time_zone_needed`.
 */
export async function createBuyerCore(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: z.output<typeof newBuyerInput>,
  options: BuyerVia = {},
): Promise<{ id: string; name: string }> {
  const timeZone = timeZoneFor(input.country, input.timeZone)
  const rcNumber = input.kind === 'company' ? (input.rcNumber ?? null) : null
  const matches = await findMatches(tx, ctx, { phone: input.phone, email: input.email, rcNumber })
  assertNoDuplicate(matches, input.duplicateOverride)
  const fields = {
    kind: input.kind,
    name: input.name,
    phone: input.phone,
    email: input.email ?? null,
    address: input.address ?? null,
    rcNumber,
    country: input.country,
    city: input.city ?? null,
    timeZone,
  }
  const [row] = await tx
    .insert(contacts)
    .values({
      organizationId: ctx.organizationId,
      ...fields,
      roles: ['buyer'],
      createdByUserId: ctx.user.id,
    })
    .returning({ id: contacts.id })
    .catch(rcRace(rcNumber))
  if (!row) throw new Error('contact insert failed')
  await addBuyerRole(tx, ctx, row.id)
  const buyer = { id: row.id, name: input.name }
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.buyer.created',
    actor: actorOf(ctx),
    target: buyerTarget(buyer),
    after: createdFields(buyerAuditFields(fields)),
    metadata: {
      existingContact: false,
      rolesBefore: [],
      rolesAfter: roleLabels(['buyer']),
      ...(options.via && { via: options.via }),
    },
  })
  await auditOverride(tx, ctx, buyer, matches, input.duplicateOverride)
  return buyer
}

/** The contact **Use {name}** picks, locked, with whether it is a buyer already. */
async function lockContact(tx: DbOrTx, ctx: ServiceContext, id: string) {
  const [row] = await tx
    .select({
      id: contacts.id,
      name: contacts.name,
      kind: contacts.kind,
      roles: contacts.roles,
      phone: contacts.phone,
      email: contacts.email,
      address: contacts.address,
      rcNumber: contacts.rcNumber,
      country: contacts.country,
      city: contacts.city,
      timeZone: contacts.timeZone,
    })
    .from(contacts)
    .where(and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.id, id)))
    .for('update')
  if (!row) throw notFound()
  return row
}

/** A blank on the contact takes the sheet's value; a value it has is kept (question 13). */
function fillBlank<T>(
  had: T | null,
  given: T | null | undefined,
  field: Kept,
  kept: Kept[],
): T | null {
  if (had !== null) {
    if (given != null && given !== had) kept.push(field)
    return had
  }
  return given ?? null
}

async function addRoleToContact(
  ctx: ServiceContext,
  input: z.output<typeof useExistingBuyerInput>,
): Promise<ContactDetail & { kept: Kept[] }> {
  return ctx.db.transaction(async (tx) => {
    await lockContactKeys(tx, ctx.organizationId)
    const added = await addRoleToContactCore(tx, ctx, input)
    return { ...(await contactDetail(tx, ctx, added.id)), kept: added.kept }
  })
}

/**
 * Blanks an application may fill on a contact it becomes the buyer of (Accept, **Use {name}**),
 * beside the sheet's: its phone (a buyer needs one) and a company's RC number.
 */
export type ExistingFill = { phone?: string; rcNumber?: string | null }

/**
 * The buyer role on an existing contact, in the caller's transaction (the sheet's **Use {name}**
 * and an application's Accept): blanks take the given values, values it has are kept (question
 * 13). The caller holds the contact-keys lock. CONFLICT `already_buyer`, `possible_duplicate`,
 * `rc_number_taken`; BAD_REQUEST `phone_invalid`, `country_needed`, `time_zone_needed`.
 */
export async function addRoleToContactCore(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: z.output<typeof useExistingBuyerInput>,
  options: BuyerVia & {
    fill?: ExistingFill
    /** Refuses the locked contact before anything is written (Accept: a company for a person). */
    check?: (c: { name: string; kind: ContactKind }) => void
    /** The sales register import adding the role: its profile carries the import (0048). */
    importJobId?: string
  } = {},
): Promise<{ id: string; name: string; kind: ContactKind; kept: Kept[] }> {
  const c = await lockContact(tx, ctx, input.contactId)
  // Only a contact the caller could open (security M2): else it doesn't exist to them.
  if (visibleRoles(ctx, c.roles).length === 0) throw notFound()
  options.check?.(c)
  if (c.roles.includes('buyer')) {
    throw conflict('already_buyer', `${c.name} is already a buyer. Open ${c.name}.`, {
      contact: { id: c.id, name: c.name },
    })
  }
  const phone = c.phone ?? options.fill?.phone ?? null
  if (!phone) {
    throw badRequest(
      'phone_invalid',
      `${c.name} has no phone number, and a buyer needs one. Add them as a new buyer instead.`,
    )
  }
  const kept: Kept[] = []
  const country = fillBlank(c.country, input.country, 'country', kept)
  if (!country) {
    throw badRequest('country_needed', `Choose ${c.name}'s country of residence.`)
  }
  const city = fillBlank(c.city, input.city, 'city', kept)
  const email = fillBlank(c.email, input.email, 'email', kept)
  // An import never fills a matched contact's details (decision 0048): its zone stays as it was.
  const timeZone = options.importJobId
    ? c.timeZone
    : c.timeZone
      ? fillBlank(c.timeZone, input.timeZone, 'timeZone', kept)
      : timeZoneFor(country, input.timeZone)
  const rcNumber =
    c.kind === 'company' && !c.rcNumber ? (options.fill?.rcNumber ?? null) : c.rcNumber
  const newPhone = phone !== c.phone ? phone : null
  const newEmail = email && !c.email ? email : null
  if (newPhone || newEmail) {
    const matches = await findMatches(tx, ctx, {
      phone: newPhone,
      email: newEmail,
      excludeId: c.id,
    })
    assertNoDuplicate(matches, undefined)
  }
  if (rcNumber !== c.rcNumber) await assertRcFree(tx, ctx, rcNumber, c.id)
  const roles: ContactRole[] = [...c.roles, 'buyer']
  const next = { ...c, phone, country, city, email, timeZone, rcNumber }
  const filled = changedFields(buyerAuditFields(c), buyerAuditFields(next))
  await tx
    .update(contacts)
    .set({
      roles,
      phone,
      country,
      city,
      email,
      timeZone,
      rcNumber,
      version: sql`${contacts.version} + 1`,
    })
    .where(and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.id, c.id)))
    .catch(rcRace(rcNumber))
  if (Object.keys(filled.after).length > 0) await bumpVendorVersion(tx, ctx, c.id)
  await addBuyerRole(tx, ctx, c.id, options.importJobId ?? null)
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.buyer.created',
    actor: actorOf(ctx),
    target: buyerTarget(c),
    after: filled.after,
    metadata: {
      existingContact: true,
      rolesBefore: roleLabels(c.roles),
      rolesAfter: roleLabels(roles),
      ...(kept.length > 0 && { kept }),
      ...(options.via && { via: options.via }),
      ...(options.jobId && { jobId: options.jobId }),
    },
  })
  return { id: c.id, name: c.name, kind: c.kind, kept }
}

type Changes = Omit<
  z.output<typeof updateBuyerInput>,
  'id' | 'expectedVersion' | 'duplicateOverride'
>

/** The buyer after an edit: a field left out stays, a blank (null) one clears. */
function applyChanges(b: BuyerRecord, input: Changes): BuyerRecord {
  const pick = <K extends keyof Changes & keyof BuyerRecord>(k: K): BuyerRecord[K] =>
    input[k] === undefined ? b[k] : (input[k] as BuyerRecord[K])
  return {
    ...b,
    name: pick('name'),
    phone: pick('phone'),
    email: pick('email'),
    address: pick('address'),
    rcNumber: b.kind === 'company' ? pick('rcNumber') : b.rcNumber,
    country: pick('country'),
    city: pick('city'),
  }
}

/**
 * Edit buyer (sales.edit): only the fields sent. CONFLICT `stale` (naming who),
 * `buyer_archived`, `shared_fields_locked`, `possible_duplicate`, `rc_number_taken`,
 * `name_taken`; BAD_REQUEST `time_zone_needed`.
 */
export async function updateBuyer(
  ctx: ServiceContext,
  input: z.output<typeof updateBuyerInput>,
): Promise<ContactDetail> {
  return ctx.db.transaction(async (tx) => {
    // Lock order: contact keys, vendor names, then the row (vendor edits take names then row).
    await lockContactKeys(tx, ctx.organizationId)
    if (input.name !== undefined) await lockVendorNames(tx, ctx.organizationId)
    const b = await loadBuyer(tx, ctx, input.id, { lock: 'update' })
    if (b.version !== input.expectedVersion) {
      const name = await contactChangedBy(tx, ctx.organizationId, b.id)
      throw conflict(
        'stale',
        `${name} changed ${b.name} a moment ago. Check the latest, then save again.`,
        { changedByName: name },
      )
    }
    if (b.archivedAt) throw buyerArchivedConflict(b.name)
    const next = applyChanges(b, input)
    if (!next.country)
      throw badRequest('country_needed', `Choose ${b.name}'s country of residence.`)
    if (!next.phone) throw badRequest('phone_invalid', 'A buyer needs a phone number.')
    const countryChanged = next.country !== b.country
    if (countryChanged || input.timeZone !== undefined) {
      next.timeZone = timeZoneFor(next.country, input.timeZone, countryChanged ? null : b.timeZone)
    }
    const diff = changedFields(buyerAuditFields(b), buyerAuditFields(next))
    const changed = new Set(Object.keys(diff.after))
    if (changed.size === 0) return contactDetail(tx, ctx, b.id)
    const locked = sharedFieldsLocked(ctx, b)
    if (locked) throw conflict('shared_fields_locked', locked)
    const isVendor = b.roles.some(isVendorRole)
    if (changed.has('name') && isVendor) await assertVendorNameFree(tx, ctx, next.name, b.id)
    let matches: ContactMatchList = []
    if (changed.has('phone') || changed.has('email')) {
      matches = await findMatches(tx, ctx, {
        phone: changed.has('phone') ? next.phone : null,
        email: changed.has('email') ? next.email : null,
        excludeId: b.id,
      })
      assertNoDuplicate(matches, input.duplicateOverride)
    }
    if (changed.has('rcNumber')) await assertRcFree(tx, ctx, next.rcNumber, b.id)
    await tx
      .update(contacts)
      .set({
        name: next.name,
        phone: next.phone,
        email: next.email,
        address: next.address,
        rcNumber: next.rcNumber,
        country: next.country,
        city: next.city,
        timeZone: next.timeZone,
        version: sql`${contacts.version} + 1`,
      })
      .where(and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.id, b.id)))
      .catch(rcRace(next.rcNumber))
    await bumpVendorVersion(tx, ctx, b.id)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.buyer.updated',
      actor: actorOf(ctx),
      target: buyerTarget(next),
      ...diff,
    })
    await auditOverride(tx, ctx, next, matches, input.duplicateOverride)
    return contactDetail(tx, ctx, b.id)
  })
}

/**
 * Archive the buyer role (sales.delete): it leaves the Buyers list; the contact's other roles,
 * its KYC and history stay. Twice is fine (Undo). Refused with an open reservation or
 * subscription (CONFLICT `buyer_has_sale`).
 */
export async function archiveBuyer(ctx: ServiceContext, id: string): Promise<BuyerRow> {
  return setArchived(ctx, id, true)
}

/** Restore (and Undo of archive). Idempotent. */
export async function restoreBuyer(ctx: ServiceContext, id: string): Promise<BuyerRow> {
  return setArchived(ctx, id, false)
}

/**
 * A buyer with a live hold or an open subscription stays: archiving would hide a sale in progress.
 * Reserve and subscribe lock the buyer FOR SHARE, so neither races this.
 */
async function assertNoOpenSale(
  tx: DbOrTx,
  organizationId: string,
  b: { id: string; name: string },
) {
  const { rows } = await tx.execute<{ open: boolean }>(sql`
    select exists (select 1 from reservations r
        where r.organization_id = ${organizationId} and r.contact_id = ${b.id} and r.status = 'active')
      or exists (select 1 from subscriptions s
        where s.organization_id = ${organizationId} and s.contact_id = ${b.id}
          and s.status in ('offered', 'active')) as open`)
  if (rows[0]?.open) {
    throw conflict(
      'buyer_has_sale',
      `${b.name} has a reservation or subscription in progress, so they stay on the list.`,
    )
  }
}

async function setArchived(ctx: ServiceContext, id: string, archive: boolean): Promise<BuyerRow> {
  return ctx.db.transaction(async (tx) => {
    const b = await loadBuyer(tx, ctx, id, { lock: 'update' })
    if (Boolean(b.archivedAt) === archive) return buyerRow(tx, ctx, b.id)
    if (archive) await assertNoOpenSale(tx, ctx.organizationId, b)
    await tx
      .update(buyerProfiles)
      .set({
        ...(archive
          ? { archivedAt: new Date(), archivedByUserId: ctx.user.id }
          : { archivedAt: null, archivedByUserId: null }),
        version: sql`${buyerProfiles.version} + 1`,
      })
      .where(
        and(
          eq(buyerProfiles.organizationId, ctx.organizationId),
          eq(buyerProfiles.contactId, b.id),
        ),
      )
    // The buyer sheet opened before the archive must not save over it.
    await tx
      .update(contacts)
      .set({ version: sql`${contacts.version} + 1` })
      .where(and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.id, b.id)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: archive ? 'sales.buyer.archived' : 'sales.buyer.restored',
      actor: actorOf(ctx),
      target: buyerTarget(b),
    })
    return buyerRow(tx, ctx, b.id)
  })
}
