import {
  CONTACT_KIND_LABELS,
  CONTACT_ROLE_LABELS,
  type ContactKind,
  type ContactRole,
  isVendorRole,
  VENDOR_TRADE_LABELS,
  type VendorTrade,
} from '@vento/shared'
import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts, vendorProfiles } from '@/db/schema'
import { conflict, isUniqueViolation, notFound } from '@/lib/errors'

// Who may reach which vendor (plan §6). Vendors are organization-wide contacts with a vendor
// profile (decision 0036): every member who can see Projects sees them, and one from another
// organization (or a contact without the role) is NOT_FOUND, whatever the id. A vendor's id is
// its contact's id.

type OrgCtx = Pick<ServiceContext, 'organizationId'>

export type VendorRecord = {
  id: string
  name: string
  kind: ContactKind
  roles: ContactRole[]
  phone: string | null
  email: string | null
  address: string | null
  rcNumber: string | null
  tin: string | null
  vatRegistered: boolean
  trades: VendorTrade[]
  paymentTerms: string | null
  /** The vendor profile's: what an edit sheet sends back. */
  version: number
  /** The vendor role's archive (the contact's own stays for other roles). */
  archivedAt: Date | null
}

export const vendorColumns = {
  id: contacts.id,
  name: contacts.name,
  kind: contacts.kind,
  roles: contacts.roles,
  phone: contacts.phone,
  email: contacts.email,
  address: contacts.address,
  rcNumber: contacts.rcNumber,
  tin: contacts.tin,
  vatRegistered: contacts.vatRegistered,
  trades: vendorProfiles.trades,
  paymentTerms: vendorProfiles.paymentTerms,
  version: vendorProfiles.version,
  archivedAt: vendorProfiles.archivedAt,
}

/** A contact joined to its vendor profile (same organization by the composite key). */
export const vendorJoin = and(
  eq(vendorProfiles.organizationId, contacts.organizationId),
  eq(vendorProfiles.contactId, contacts.id),
)

/**
 * A vendor of this organization, or NOT_FOUND. `share` keeps it (and its archive state) still
 * while a rate or registration is written against it; `update` is for changing the vendor.
 */
export async function loadVendor(
  db: DbOrTx,
  ctx: OrgCtx,
  id: string,
  options: { lock?: 'share' | 'update' } = {},
): Promise<VendorRecord> {
  const query = db
    .select(vendorColumns)
    .from(contacts)
    .innerJoin(vendorProfiles, vendorJoin)
    .where(and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.id, id)))
  const [row] = options.lock
    ? await query.for(options.lock, { of: [contacts, vendorProfiles] })
    : await query
  if (!row) throw notFound()
  return row
}

export function vendorArchivedConflict(name: string) {
  return conflict('vendor_archived', `${name} is archived. Restore it to make changes.`)
}

/**
 * Vendor names are unique among live vendors (any case), but the name lives on the contact and
 * the archive on the profile, so no index can hold it: every write that sets a vendor's name
 * queues here first, per organization, then checks.
 */
export async function lockVendorNames(tx: DbOrTx, organizationId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`vendor-names:${organizationId}`}::text, 0))`,
  )
}

/** CONFLICT `name_taken` naming the live vendor to open, when another one has this name. */
export async function assertVendorNameFree(
  db: DbOrTx,
  ctx: OrgCtx,
  name: string,
  excludeId?: string,
): Promise<void> {
  const [row] = await db
    .select({ id: contacts.id, name: contacts.name })
    .from(contacts)
    .innerJoin(vendorProfiles, vendorJoin)
    .where(
      and(
        eq(contacts.organizationId, ctx.organizationId),
        isNull(vendorProfiles.archivedAt),
        sql`lower(${contacts.name}) = lower(${name})`,
        excludeId ? ne(contacts.id, excludeId) : undefined,
      ),
    )
    .limit(1)
  if (row) {
    throw conflict('name_taken', `There's already a vendor called ${row.name}. Open it instead.`, {
      vendor: row,
    })
  }
}

function rcTaken(rcNumber: string, holder: { id: string; name: string } | null) {
  return holder
    ? conflict('rc_number_taken', `${holder.name} already uses ${rcNumber}. Open it instead.`, {
        vendor: holder,
      })
    : conflict('rc_number_taken', `Another contact already uses ${rcNumber}. Check the number.`)
}

/** The live contact holding this RC number, named only when it is a vendor (decision 0036). */
async function rcHolder(db: DbOrTx, ctx: OrgCtx, rcNumber: string, excludeId?: string) {
  const [row] = await db
    .select({ id: contacts.id, name: contacts.name, profileId: vendorProfiles.id })
    .from(contacts)
    .leftJoin(vendorProfiles, vendorJoin)
    .where(
      and(
        eq(contacts.organizationId, ctx.organizationId),
        isNull(contacts.archivedAt),
        sql`upper(${contacts.rcNumber}) = upper(${rcNumber})`,
        excludeId ? ne(contacts.id, excludeId) : undefined,
      ),
    )
    .limit(1)
  if (!row) return undefined
  return row.profileId ? { id: row.id, name: row.name } : null
}

/** CONFLICT `rc_number_taken` when a live contact already has this RC number. */
export async function assertRcFree(
  db: DbOrTx,
  ctx: OrgCtx,
  rcNumber: string | null,
  excludeId?: string,
): Promise<void> {
  if (!rcNumber) return
  const holder = await rcHolder(db, ctx, rcNumber, excludeId)
  if (holder !== undefined) throw rcTaken(rcNumber, holder)
}

/** The partial unique index caught an RC number taken by a write that raced the check. */
export function rcRace(rcNumber: string | null) {
  return (error: unknown): never => {
    throw isUniqueViolation(error, 'contacts_org_rc_unique') && rcNumber
      ? rcTaken(rcNumber, null)
      : error
  }
}

export const vendorTarget = (v: Pick<VendorRecord, 'id' | 'name'>) => ({
  type: 'vendor',
  id: v.id,
  label: v.name,
})

type AuditFields = {
  name: string
  kind: string
  roles: string[]
  trades: string[]
  phone: string | null
  email: string | null
  address: string | null
  rcNumber: string | null
  tin: string | null
  vatRegistered: boolean
  paymentTerms: string | null
}

/** The vendor as the audit log reads it: labels, never codes. */
export function vendorAuditFields(
  v: Omit<VendorRecord, 'id' | 'version' | 'archivedAt'>,
): AuditFields {
  return {
    name: v.name,
    kind: CONTACT_KIND_LABELS[v.kind],
    // Only the vendor sheet's own roles: a buyer role isn't the vendor's audit to record.
    roles: v.roles.filter(isVendorRole).map((r) => CONTACT_ROLE_LABELS[r]),
    trades: v.trades.map((t) => VENDOR_TRADE_LABELS[t]),
    phone: v.phone,
    email: v.email,
    address: v.address,
    rcNumber: v.rcNumber,
    tin: v.tin,
    vatRegistered: v.vatRegistered,
    paymentTerms: v.paymentTerms,
  }
}
