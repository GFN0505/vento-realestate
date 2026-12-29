import {
  type addRegistrationInput,
  type certificateLinkInput,
  type createVendorInput,
  isVendorRole,
  registrationBodyName,
  type removeRegistrationInput,
  TIN_FOR_PERSON_MESSAGE,
  taxIdHeldMessage,
  tinAllowed,
  type updateVendorInput,
  type VendorDetail,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts, vendorProfiles, vendorRegistrations } from '@/db/schema'
import { badRequest, conflict, guardDetail, isGuardViolation, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { changedFields, createdFields } from '@/modules/contacts/contact-audit'
import { contactChangedBy } from '@/modules/contacts/contact-changed-by'
import { assertNoDuplicate, findMatches, lockContactKeys } from '@/modules/contacts/contact-match'
import {
  attachFile,
  type DownloadLink,
  keepUpload,
  signDownload,
} from '@/modules/files/files.records'
import {
  assertRcFree,
  assertVendorNameFree,
  loadVendor,
  lockVendorNames,
  rcRace,
  type VendorRecord,
  vendorArchivedConflict,
  vendorAuditFields,
  vendorTarget,
} from './vendors-access'
import { openPoCount, vendorDetail } from './vendors-read'

// Vendors and contractors (plan §2, §5): a contact with the vendor or contractor role and its
// vendor profile (decision 0036), written together. Every change is audited on the vendor, so it
// stays out of any one project's Activity. Organization-wide: the router asks for every company
// and project before anything but adding one (owner decision B).

/** Adds a vendor or contractor (projects.create): the contact and its profile together. */
export async function createVendor(
  ctx: ServiceContext,
  input: z.output<typeof createVendorInput>,
): Promise<VendorDetail> {
  if (!tinAllowed(input.kind, input.tin)) {
    throw badRequest('tin_not_for_people', TIN_FOR_PERSON_MESSAGE)
  }
  return ctx.db.transaction(async (tx) => {
    await lockVendorNames(tx, ctx.organizationId)
    await assertVendorNameFree(tx, ctx, input.name)
    const rcNumber = input.rcNumber ?? null
    await assertRcFree(tx, ctx, rcNumber)
    const [contact] = await tx
      .insert(contacts)
      .values({
        organizationId: ctx.organizationId,
        kind: input.kind,
        name: input.name,
        phone: input.phone ?? null,
        email: input.email ?? null,
        address: input.address ?? null,
        rcNumber,
        tin: input.tin ?? null,
        vatRegistered: input.vatRegistered,
        roles: input.roles,
        createdByUserId: ctx.user.id,
      })
      .returning({ id: contacts.id })
      .catch(rcRace(rcNumber))
    if (!contact) throw new Error('contact insert failed')
    await tx.insert(vendorProfiles).values({
      organizationId: ctx.organizationId,
      contactId: contact.id,
      trades: input.trades,
      paymentTerms: input.paymentTerms ?? null,
    })
    const v = await loadVendor(tx, ctx, contact.id)
    const after = createdFields(vendorAuditFields(v))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.vendor.created',
      actor: actorOf(ctx),
      target: vendorTarget(v),
      after,
    })
    return vendorDetail(tx, ctx, v.id)
  })
}

type Changes = Omit<z.output<typeof updateVendorInput>, 'id' | 'expectedVersion'>

/**
 * The vendor after an edit: a field left out stays, a blank (null) one clears. The sheet sends
 * only vendor and contractor; any other role the contact holds (a buyer) is kept (Sales slice 2
 * plan, risk 2), so a vendor edit never drops it.
 */
function applyChanges(v: VendorRecord, input: Changes): VendorRecord {
  const pick = <K extends keyof Changes & keyof VendorRecord>(k: K): VendorRecord[K] =>
    input[k] === undefined ? v[k] : (input[k] as VendorRecord[K])
  return {
    ...v,
    kind: pick('kind'),
    name: pick('name'),
    roles:
      input.roles === undefined
        ? v.roles
        : [...v.roles.filter((r) => !isVendorRole(r)), ...input.roles],
    trades: pick('trades'),
    phone: pick('phone'),
    email: pick('email'),
    address: pick('address'),
    rcNumber: pick('rcNumber'),
    tin: pick('tin'),
    vatRegistered: pick('vatRegistered'),
    paymentTerms: pick('paymentTerms'),
  }
}

const CONTACT_KEYS = [
  'kind',
  'name',
  'roles',
  'phone',
  'email',
  'address',
  'rcNumber',
  'tin',
  'vatRegistered',
] as const

function buyerNeedsPhone(name: string) {
  return badRequest('phone_invalid', `${name} is also a buyer, so it needs a phone number.`)
}

/**
 * A vendor that is also a buyer (Sales slice 2 review 1): it keeps a phone and its kind, and a new
 * phone or email goes through the buyers' duplicate check, as the buyer sheet's would.
 */
async function assertBuyerKept(
  tx: DbOrTx,
  ctx: ServiceContext,
  v: VendorRecord,
  next: VendorRecord,
  changed: ReadonlySet<string>,
): Promise<void> {
  if (!next.phone) throw buyerNeedsPhone(v.name)
  if (next.kind !== v.kind) {
    throw conflict(
      'shared_fields_locked',
      `${v.name} is also a buyer, so it stays a ${v.kind === 'company' ? 'company' : 'person'}.`,
    )
  }
  if (changed.has('phone') || changed.has('email')) {
    const matches = await findMatches(tx, ctx, {
      phone: changed.has('phone') ? next.phone : null,
      email: changed.has('email') ? next.email : null,
      excludeId: v.id,
    })
    assertNoDuplicate(matches, undefined)
  }
}

/** A person's sealed NIN or Tax ID on the vendor (Finance slice 8, decision 0081), or null. */
async function sealedTaxIdForm(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  contactId: string,
): Promise<'nin' | 'tax_id' | null> {
  const [row] = await tx
    .select({ form: vendorProfiles.taxIdForm })
    .from(vendorProfiles)
    .where(
      and(
        eq(vendorProfiles.organizationId, ctx.organizationId),
        eq(vendorProfiles.contactId, contactId),
      ),
    )
  return row?.form ?? null
}

const taxIdHeld = (name: string, form: 'nin' | 'tax_id') =>
  conflict('tax_id_held', taxIdHeldMessage(name, form))

/** A person holding a sealed tax ID stays a person until it is removed (0108's guard backs it). */
async function assertNoSealedTaxId(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  v: { id: string; name: string },
): Promise<void> {
  const form = await sealedTaxIdForm(tx, ctx, v.id)
  if (form) throw taxIdHeld(v.name, form)
}

/**
 * Edit vendor (projects.edit, every company and project): only the fields sent. CONFLICT
 * `stale` (naming who), `vendor_archived`, `name_taken`, `rc_number_taken`.
 */
export async function updateVendor(
  ctx: ServiceContext,
  input: z.output<typeof updateVendorInput>,
): Promise<VendorDetail> {
  return ctx.db.transaction(async (tx) => {
    // Lock order as the buyer sheet's: contact keys, vendor names, then the row.
    await lockContactKeys(tx, ctx.organizationId)
    await lockVendorNames(tx, ctx.organizationId)
    const v = await loadVendor(tx, ctx, input.id, { lock: 'update' })
    if (v.version !== input.expectedVersion) {
      const name = await contactChangedBy(tx, ctx.organizationId, v.id)
      throw conflict(
        'stale',
        `${name} changed this vendor a moment ago. Check the latest, then save again.`,
        { changedByName: name },
      )
    }
    if (v.archivedAt) throw vendorArchivedConflict(v.name)
    const next = applyChanges(v, input)
    if (!tinAllowed(next.kind, next.tin))
      throw badRequest('tin_not_for_people', TIN_FOR_PERSON_MESSAGE)
    if (next.kind === 'company' && v.kind !== 'company') await assertNoSealedTaxId(tx, ctx, v)
    const diff = changedFields(vendorAuditFields(v), vendorAuditFields(next))
    if (Object.keys(diff.after).length === 0) return vendorDetail(tx, ctx, v.id)
    if (next.name.toLowerCase() !== v.name.toLowerCase()) {
      await assertVendorNameFree(tx, ctx, next.name, v.id)
    }
    if (next.rcNumber && next.rcNumber.toUpperCase() !== (v.rcNumber ?? '').toUpperCase()) {
      await assertRcFree(tx, ctx, next.rcNumber, v.id)
    }
    const changed = new Set(Object.keys(diff.after))
    if (v.roles.includes('buyer')) await assertBuyerKept(tx, ctx, v, next, changed)
    if (CONTACT_KEYS.some((k) => changed.has(k))) {
      await tx
        .update(contacts)
        .set({
          kind: next.kind,
          name: next.name,
          roles: next.roles,
          phone: next.phone,
          email: next.email,
          address: next.address,
          rcNumber: next.rcNumber,
          tin: next.tin,
          vatRegistered: next.vatRegistered,
          version: sql`${contacts.version} + 1`,
        })
        .where(and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.id, v.id)))
        .catch(rcRace(next.rcNumber))
        .catch((error: unknown) => {
          // The guards back up assertBuyerKept and assertNoSealedTaxId: the same answers for a race.
          if (isGuardViolation(error, 'contacts_buyer_identity')) throw buyerNeedsPhone(v.name)
          if (isGuardViolation(error, 'vendor_profiles_tax_id')) {
            // The failed UPDATE aborted the transaction: no query now. The guard's hint names the
            // form it found.
            throw taxIdHeld(v.name, guardDetail(error).hint === 'nin' ? 'nin' : 'tax_id')
          }
          throw error
        })
    }
    await tx
      .update(vendorProfiles)
      .set({
        trades: next.trades,
        paymentTerms: next.paymentTerms,
        version: sql`${vendorProfiles.version} + 1`,
      })
      .where(
        and(
          eq(vendorProfiles.organizationId, ctx.organizationId),
          eq(vendorProfiles.contactId, v.id),
        ),
      )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.vendor.updated',
      actor: actorOf(ctx),
      target: vendorTarget(next),
      ...diff,
    })
    return vendorDetail(tx, ctx, v.id)
  })
}

/**
 * Archive (projects.delete, every company and project): leaves the list and the pickers; its
 * rates, registrations and history stay. Twice is fine (Undo). CONFLICT `vendor_has_open_pos`.
 */
export async function archiveVendor(ctx: ServiceContext, id: string): Promise<VendorDetail> {
  return setArchived(ctx, id, true)
}

/** Restore (and Undo of archive): only while no live vendor has taken its name. */
export async function restoreVendor(ctx: ServiceContext, id: string): Promise<VendorDetail> {
  return setArchived(ctx, id, false)
}

async function setArchived(
  ctx: ServiceContext,
  id: string,
  archive: boolean,
): Promise<VendorDetail> {
  return ctx.db.transaction(async (tx) => {
    if (!archive) await lockVendorNames(tx, ctx.organizationId)
    const v = await loadVendor(tx, ctx, id, { lock: 'update' })
    if (Boolean(v.archivedAt) === archive) return vendorDetail(tx, ctx, v.id)
    if (archive) {
      const open = await openPoCount(tx, ctx.organizationId, v.id)
      if (open > 0) {
        throw conflict(
          'vendor_has_open_pos',
          `${v.name} has ${open === 1 ? '1 open PO' : `${open} open POs`}. Close or cancel ${open === 1 ? 'it' : 'them'} before archiving.`,
        )
      }
    } else {
      await assertVendorNameFree(tx, ctx, v.name, v.id)
    }
    await tx
      .update(vendorProfiles)
      .set({
        ...(archive
          ? { archivedAt: new Date(), archivedByUserId: ctx.user.id }
          : { archivedAt: null, archivedByUserId: null }),
        // An edit sheet opened before the archive must not save over it.
        version: sql`${vendorProfiles.version} + 1`,
      })
      .where(
        and(
          eq(vendorProfiles.organizationId, ctx.organizationId),
          eq(vendorProfiles.contactId, v.id),
        ),
      )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: archive ? 'projects.vendor.archived' : 'projects.vendor.restored',
      actor: actorOf(ctx),
      target: vendorTarget(v),
    })
    return vendorDetail(tx, ctx, v.id)
  })
}

/**
 * Add registration (projects.edit, every company and project): a new row with its certificate,
 * renewals included. The certificate must be the caller's finished `vendor_certificate` upload
 * (else BAD_REQUEST `file_unavailable`); it is copied to kept storage before the transaction, so
 * no lock waits on the bucket. CONFLICT `vendor_archived`.
 */
export async function addRegistration(
  ctx: ServiceContext,
  input: z.output<typeof addRegistrationInput>,
): Promise<VendorDetail> {
  // Another organization's vendor is NOT_FOUND, and an archived one refused, before any file is
  // copied, so a refusal never leaves a kept copy nothing points at. Checked again under lock.
  const found = await loadVendor(ctx.db, ctx, input.vendorId)
  if (found.archivedAt) throw vendorArchivedConflict(found.name)
  if (input.body === 'other' && !input.bodyOther) {
    throw badRequest('body_other_needed', 'Name the body, e.g. NIOB.')
  }
  await keepUpload(ctx, input.certificateFileId, 'vendor_certificate')
  return ctx.db.transaction(async (tx) => {
    // FOR SHARE: the vendor stays live until this registration commits.
    const v = await loadVendor(tx, ctx, input.vendorId, { lock: 'share' })
    if (v.archivedAt) throw vendorArchivedConflict(v.name)
    await attachFile(tx, ctx, input.certificateFileId, 'vendor_certificate', { kept: true })
    const [row] = await tx
      .insert(vendorRegistrations)
      .values({
        organizationId: ctx.organizationId,
        contactId: v.id,
        body: input.body,
        bodyOther: input.body === 'other' ? input.bodyOther : null,
        number: input.number,
        expiresOn: input.expiresOn,
        certificateFileId: input.certificateFileId,
        addedByUserId: ctx.user.id,
      })
      .returning({ id: vendorRegistrations.id })
    if (!row) throw new Error('registration insert failed')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.vendor.registration_changed',
      actor: actorOf(ctx),
      target: vendorTarget(v),
      metadata: {
        change: 'added',
        registrationId: row.id,
        body: registrationBodyName(input.body, input.bodyOther),
        number: input.number,
        expiresOn: input.expiresOn,
      },
    })
    return vendorDetail(tx, ctx, v.id)
  })
}

/** The registration and its vendor, locked for the removal columns to change; else NOT_FOUND. */
async function lockRegistration(tx: DbOrTx, ctx: ServiceContext, id: string) {
  const [row] = await tx
    .select({
      id: vendorRegistrations.id,
      vendorId: vendorRegistrations.contactId,
      body: vendorRegistrations.body,
      bodyOther: vendorRegistrations.bodyOther,
      number: vendorRegistrations.number,
      expiresOn: vendorRegistrations.expiresOn,
      removedAt: vendorRegistrations.removedAt,
    })
    .from(vendorRegistrations)
    .where(
      and(
        eq(vendorRegistrations.organizationId, ctx.organizationId),
        eq(vendorRegistrations.id, id),
      ),
    )
    .for('update')
  if (!row) throw notFound()
  return row
}

/**
 * Remove registration (a wrong entry; projects.edit, every company and project): it leaves the
 * current ones and stays in the history with the reason. CONFLICT `already_removed`,
 * `vendor_archived`.
 */
export async function removeRegistration(
  ctx: ServiceContext,
  input: z.output<typeof removeRegistrationInput>,
): Promise<VendorDetail> {
  return ctx.db.transaction(async (tx) => {
    const r = await lockRegistration(tx, ctx, input.id)
    const v = await loadVendor(tx, ctx, r.vendorId, { lock: 'share' })
    if (r.removedAt) {
      throw conflict('already_removed', 'This registration was removed already.')
    }
    if (v.archivedAt) throw vendorArchivedConflict(v.name)
    await tx
      .update(vendorRegistrations)
      .set({ removedAt: new Date(), removedByUserId: ctx.user.id, removedReason: input.reason })
      .where(
        and(
          eq(vendorRegistrations.organizationId, ctx.organizationId),
          eq(vendorRegistrations.id, r.id),
        ),
      )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.vendor.registration_changed',
      actor: actorOf(ctx),
      target: vendorTarget(v),
      metadata: {
        change: 'removed',
        registrationId: r.id,
        body: registrationBodyName(r.body, r.bodyOther),
        number: r.number,
        expiresOn: r.expiresOn,
        reason: input.reason,
      },
    })
    return vendorDetail(tx, ctx, v.id)
  })
}

/**
 * A 5-minute link to a registration's certificate (decision 0025), removed ones included (the
 * history shows them). Audited in the same transaction (audit log only), never naming the file.
 */
export async function certificateLink(
  ctx: ServiceContext,
  input: z.output<typeof certificateLinkInput>,
): Promise<DownloadLink> {
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        vendorId: contacts.id,
        vendorName: contacts.name,
        body: vendorRegistrations.body,
        bodyOther: vendorRegistrations.bodyOther,
        fileId: vendorRegistrations.certificateFileId,
      })
      .from(vendorRegistrations)
      .innerJoin(
        contacts,
        and(
          eq(contacts.organizationId, vendorRegistrations.organizationId),
          eq(contacts.id, vendorRegistrations.contactId),
        ),
      )
      .where(
        and(
          eq(vendorRegistrations.organizationId, ctx.organizationId),
          eq(vendorRegistrations.id, input.registrationId),
        ),
      )
    if (!row) throw notFound()
    const body = registrationBodyName(row.body, row.bodyOther)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.file.link_issued',
      actor: actorOf(ctx),
      target: vendorTarget({ id: row.vendorId, name: row.vendorName }),
      metadata: {
        purpose: 'vendor_certificate',
        registrationId: input.registrationId,
        fileId: row.fileId,
        disposition: input.disposition,
      },
    })
    return signDownload({ ...ctx, db: tx }, row.fileId, {
      purpose: 'vendor_certificate',
      disposition: input.disposition,
      filename: `${row.vendorName} · ${body} certificate`,
    })
  })
}
