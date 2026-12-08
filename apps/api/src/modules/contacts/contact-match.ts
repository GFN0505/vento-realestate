import { type ContactMatch, MAX_MATCHES, type MatchKey, phoneKey } from '@vento/shared'
import { and, asc, eq, ne, or, type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { buyerProfiles, contacts } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { visibleRoles } from './contact-edit-rights'

// The duplicate check (Sales slice 2 plan §2, owner answer 11): every contact of the
// organization, vendors and archived roles included, by phone key, email and RC number. The
// sheet asks as the person types; the server asks again on every create and phone or email
// change, under one lock per organization, so a race or a skipped sheet is still caught.

export type MatchKeys = {
  phone?: string | null
  email?: string | null
  rcNumber?: string | null
  excludeId?: string
}

/** A match as the server knows it: always with its id and name, for the checks below. */
export type FoundMatch = Omit<ContactMatch, 'id' | 'name'> & { id: string; name: string }
export type ContactMatchList = FoundMatch[]

/**
 * A match as the viewer may see it (security M2): a contact they can't open is only "someone",
 * with no id or name, so the check can't be used to learn who holds a phone number.
 */
export function publicMatch(m: FoundMatch): ContactMatch {
  return m.canOpen ? m : { ...m, id: null, name: null }
}

/** Queues every write that sets a contact's phone or email in this organization. */
export async function lockContactKeys(tx: DbOrTx, organizationId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`contact-keys:${organizationId}`}::text, 0))`,
  )
}

/** Up to five contacts sharing a key, the viewer's visible roles only, by name. */
export async function findMatches(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member' | 'features'>,
  keys: MatchKeys,
): Promise<FoundMatch[]> {
  const phone = phoneKey(keys.phone)
  const email = keys.email?.trim().toLowerCase() || null
  const rc = keys.rcNumber?.trim().toUpperCase() || null
  const any: SQL[] = []
  if (phone) any.push(eq(contacts.phoneKey, phone))
  if (email) any.push(sql`lower(${contacts.email}) = ${email}`)
  // RC numbers are unique among live contacts only (contacts_org_rc_unique).
  if (rc) any.push(sql`(upper(${contacts.rcNumber}) = ${rc} and ${contacts.archivedAt} is null)`)
  if (any.length === 0) return []
  const rows = await db
    .select({
      id: contacts.id,
      name: contacts.name,
      kind: contacts.kind,
      roles: contacts.roles,
      phoneKey: contacts.phoneKey,
      email: contacts.email,
      rcNumber: contacts.rcNumber,
      archivedAt: contacts.archivedAt,
      buyerSince: buyerProfiles.createdAt,
      buyerArchivedAt: buyerProfiles.archivedAt,
    })
    .from(contacts)
    .leftJoin(
      buyerProfiles,
      and(
        eq(buyerProfiles.organizationId, contacts.organizationId),
        eq(buyerProfiles.contactId, contacts.id),
      ),
    )
    .where(
      and(
        eq(contacts.organizationId, ctx.organizationId),
        or(...any),
        keys.excludeId ? ne(contacts.id, keys.excludeId) : undefined,
      ),
    )
    .orderBy(asc(sql`lower(${contacts.name})`), asc(contacts.id))
    .limit(MAX_MATCHES)
  return rows.map((r) => {
    const matchedOn: MatchKey[] = []
    if (phone && r.phoneKey === phone) matchedOn.push('phone')
    if (email && r.email?.toLowerCase() === email) matchedOn.push('email')
    if (rc && r.rcNumber?.toUpperCase() === rc && !r.archivedAt) matchedOn.push('rc_number')
    const roles = visibleRoles(ctx, r.roles)
    return {
      id: r.id,
      name: r.name,
      kind: r.kind,
      matchedOn,
      roles,
      buyerSince: r.buyerSince?.toISOString() ?? null,
      buyerArchived: r.buyerArchivedAt !== null,
      canOpen: roles.length > 0,
      canCreateAnyway: !matchedOn.includes('rc_number'),
    }
  })
}

/** The words of the first match: "This phone number belongs to Chidi Eze." */
function duplicateMessage(m: FoundMatch): string {
  const key =
    m.matchedOn[0] === 'email'
      ? 'email'
      : m.matchedOn[0] === 'rc_number'
        ? 'RC number'
        : 'phone number'
  return m.canOpen
    ? `This ${key} belongs to ${m.name}. Use ${m.name}, or create a new buyer anyway.`
    : `This ${key} belongs to another contact. Check it, or create a new buyer anyway.`
}

/**
 * CONFLICT `possible_duplicate` with the matches (as the viewer may see them), unless an override
 * names every match it could see (a new match since the sheet checked asks again; one it can't
 * open has no id to name). An RC number match can't be overridden: CONFLICT `rc_number_taken`.
 */
export function assertNoDuplicate(
  matches: readonly FoundMatch[],
  override: { contactIds: readonly string[] } | undefined,
): void {
  if (matches.length === 0) return
  const rcHolder = matches.find((m) => m.matchedOn.includes('rc_number'))
  if (override && rcHolder) {
    throw rcHolder.canOpen
      ? conflict(
          'rc_number_taken',
          `${rcHolder.name} already uses this RC number. Use ${rcHolder.name} instead.`,
          { contact: { id: rcHolder.id, name: rcHolder.name } },
        )
      : conflict(
          'rc_number_taken',
          'Another contact already uses this RC number. Check the number.',
        )
  }
  const allowed = new Set(override?.contactIds ?? [])
  const first = matches[0]
  const named = (m: FoundMatch) => (m.canOpen ? allowed.has(m.id) : override !== undefined)
  if (first && !matches.every(named)) {
    throw conflict('possible_duplicate', duplicateMessage(first), {
      matches: matches.map(publicMatch),
    })
  }
}
