import { type ContactKind, type ContactRole, countryName, zonesFor } from '@vento/shared'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { buyerProfiles, contacts } from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'

// Who may reach which buyer (Sales slice 2 plan §5). Buyers are organization-wide contacts with
// a buyer profile (decision 0036); one from another organization, or a contact without the role,
// is NOT_FOUND whatever the id. A buyer's id is its contact's.

/**
 * A project limit in raw SQL on the alias `p` (a projects row): the member's companies and
 * projects. Undefined without limits.
 */
function projectLimitSql(member: ServiceContext['member']): SQL | undefined {
  const parts: SQL[] = []
  if (member.entityIds !== null) {
    parts.push(
      member.entityIds.length
        ? sql`p.entity_id in (${sql.join(
            member.entityIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`
        : sql`false`,
    )
  }
  if (member.projectIds !== null) {
    parts.push(
      member.projectIds.length
        ? sql`p.id in (${sql.join(
            member.projectIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`
        : sql`false`,
    )
  }
  return parts.length ? sql.join(parts, sql` and `) : undefined
}

/**
 * The company and project limits on buyers (slice 3 plan §4), one SQL fragment every buyer and
 * KYC read and write uses, correlated on `contacts`: a buyer with no live hold or open sale at
 * all, or with one in a project the member reaches ("or none yet", spec). Members without
 * limits see every buyer.
 */
export function buyerScope(ctx: Pick<ServiceContext, 'organizationId' | 'member'>): SQL {
  const limit = projectLimitSql(ctx.member)
  if (!limit) return sql`true`
  const org = qualified(contacts.organizationId)
  const id = qualified(contacts.id)
  // Only live ties count (security review): an ended hold or a lapsed or cancelled offer in a
  // project the member reaches doesn't open the buyer to them, and doesn't hide one with none.
  const liveHold = sql`br.status = 'active'`
  const openSale = sql`bs.status in ('offered', 'active', 'completed')`
  return sql`(
    (not exists (select 1 from reservations br
        where br.organization_id = ${org} and br.contact_id = ${id} and ${liveHold})
      and not exists (select 1 from subscriptions bs
        where bs.organization_id = ${org} and bs.contact_id = ${id} and ${openSale}))
    or exists (select 1 from reservations br
        join projects p on p.organization_id = br.organization_id and p.id = br.project_id
        where br.organization_id = ${org} and br.contact_id = ${id} and ${liveHold} and ${limit})
    or exists (select 1 from subscriptions bs
        join projects p on p.organization_id = bs.organization_id and p.id = bs.project_id
        where bs.organization_id = ${org} and bs.contact_id = ${id} and ${openSale} and ${limit}))`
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
