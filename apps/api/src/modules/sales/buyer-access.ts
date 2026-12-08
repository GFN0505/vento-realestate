import { type ContactKind, type ContactRole, countryName, zonesFor } from '@vento/shared'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { buyerProfiles, contacts } from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'

// Who may reach which buyer (Sales slice 2 plan §5). Buyers are organization-wide contacts with
// a buyer profile (decision 0036); one from another organization, or a contact without the role,
// is NOT_FOUND whatever the id. A buyer's id is its contact's.

/**
 * The company and project limits on buyers, one SQL fragment every buyer and KYC read and write
 * uses. In slice 2 no buyer has a reservation or subscription yet, so every buyer is in scope
 * ("or none yet", spec). Slice 3 replaces the body with "no reservation or subscription, or one
 * in a project in projectScope(ctx)" and adds its tests.
 */
export function buyerScope(_ctx: Pick<ServiceContext, 'organizationId' | 'member'>): SQL {
  return sql`true`
}

/** A contact joined to its buyer profile (same organization by the composite key). */
export const buyerJoin = and(
  eq(buyerProfiles.organizationId, contacts.organizationId),
  eq(buyerProfiles.contactId, contacts.id),
) as SQL

export type BuyerRecord = {
  id: string
  name: string
  kind: ContactKind
  roles: ContactRole[]
  phone: string | null
  email: string | null
  address: string | null
  rcNumber: string | null
  country: string | null
  city: string | null
  timeZone: string | null
  /** The contact's: what the buyer sheet sends back. */
  version: number
  since: Date
  archivedAt: Date | null
}

export const buyerColumns = {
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
  version: contacts.version,
  since: buyerProfiles.createdAt,
  archivedAt: buyerProfiles.archivedAt,
}

/**
 * A buyer of this organization in scope, or NOT_FOUND. `update` locks the contact and profile
 * for a change; `share` keeps them still while the KYC is written.
 */
export async function loadBuyer(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  id: string,
  options: { lock?: 'share' | 'update' } = {},
): Promise<BuyerRecord> {
  const query = db
    .select(buyerColumns)
    .from(contacts)
    .innerJoin(buyerProfiles, buyerJoin)
    .where(
      and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.id, id), buyerScope(ctx)),
    )
  const [row] = options.lock
    ? await query.for(options.lock, { of: [contacts, buyerProfiles] })
    : await query
  if (!row) throw notFound()
  return row
}

export const buyerTarget = (b: { id: string; name: string }) => ({
  type: 'buyer',
  id: b.id,
  label: b.name,
})

export function buyerArchivedConflict(name: string) {
  return conflict('buyer_archived', `${name} is archived as a buyer. Restore them to make changes.`)
}

/**
 * The buyer's time zone (plan question 7): the one chosen, which must be the country's; else the
 * country's only zone; else the one already held if it is still the country's. A country with
 * several zones and none chosen is BAD_REQUEST `time_zone_needed`.
 */
export function timeZoneFor(
  country: string,
  given: string | null | undefined,
  current: string | null = null,
): string {
  const zones = zonesFor(country)
  const name = countryName(country)
  if (given) {
    if (!zones.includes(given)) {
      throw badRequest('time_zone_needed', `Choose a time zone in ${name}.`)
    }
    return given
  }
  if (zones.length === 1 && zones[0]) return zones[0]
  if (current && zones.includes(current)) return current
  throw badRequest('time_zone_needed', `${name} has several time zones. Choose the buyer's.`)
}
