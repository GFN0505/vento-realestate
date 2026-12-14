import { type ApplicationMatch, type ContactKind, MAX_MATCHES } from '@vento/shared'
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { buyerKyc, buyerProfiles, contacts } from '@/db/schema'
import { visibleRoles } from '@/modules/contacts/contact-edit-rights'
import { type FoundMatch, findMatches } from '@/modules/contacts/contact-match'
import { buyerScope } from '../buyer-access'

// The review's duplicate check (plan §4): the buyer sheet's (phone key, email, RC number) on what
// the applicant typed, plus their ID number's keyed hash against live buyers' own KYC
// (individuals only: a company's ID is its director's, who may also be a buyer). The ID match
// shows only to people with Compliance view, and an ID holder the viewer can't reach is only
// "someone" (security M2). Hashes are compared, never numbers (decision 0041).

type Ctx = Pick<ServiceContext, 'organizationId' | 'member' | 'features'>

export type MatchSource = {
  kind: ContactKind
  phone: string
  email: string | null
  rcNumber: string | null
  idNumberHash: Buffer | null
}

/** A live individual buyer whose own KYC holds this number, other than `excludeId`. */
export async function idHolder(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  hash: Buffer,
  excludeId?: string,
): Promise<
  {
    id: string
    name: string
    kind: ContactKind
    roles: (typeof contacts.$inferSelect)['roles']
    buyerSince: Date
    inScope: boolean
  }[]
> {
  return db
    .select({
      id: contacts.id,
      name: contacts.name,
      kind: contacts.kind,
      roles: contacts.roles,
      buyerSince: buyerProfiles.createdAt,
      inScope: sql<boolean>`(${buyerScope(ctx)})`,
    })
    .from(buyerKyc)
    .innerJoin(
      buyerProfiles,
      and(
        eq(buyerProfiles.organizationId, buyerKyc.organizationId),
        eq(buyerProfiles.contactId, buyerKyc.contactId),
      ),
    )
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, buyerKyc.organizationId),
        eq(contacts.id, buyerKyc.contactId),
      ),
    )
    .where(
      and(
        eq(buyerKyc.organizationId, ctx.organizationId),
        eq(buyerKyc.idNumberHash, hash),
        eq(contacts.kind, 'individual'),
        isNull(buyerProfiles.archivedAt),
        excludeId ? ne(contacts.id, excludeId) : undefined,
      ),
    )
    .orderBy(asc(contacts.id))
    .limit(MAX_MATCHES)
}

type Draft = Omit<FoundMatch, 'matchedOn' | 'id' | 'name'> & {
  id: string | null
  name: string | null
  matchedOn: ApplicationMatch['matchedOn']
}

/**
 * A match as the viewer may see it: one they can't open says only that someone matched, and on
 * what (security review: no id, name, kind, roles or buyer-since to piece a person together).
 */
function shown(m: Draft): ApplicationMatch {
  if (m.canOpen) return m
  return {
    ...m,
    id: null,
    name: null,
    kind: null,
    roles: [],
    buyerSince: null,
    buyerArchived: false,
  }
}

/** "Someone holds this ID": an ID holder the viewer can't reach. */
const someoneWithThisId: Draft = {
  id: null,
  name: null,
  kind: 'individual',
  matchedOn: ['id'],
  roles: [],
  buyerSince: null,
  buyerArchived: false,
  canOpen: false,
  canCreateAnyway: false,
}

/**
 * Who the application may already be (the duplicate panel): phone, email and RC matches for
 * everyone who sees the review; the ID match only with Compliance view. An ID match can't be
 * accepted as a new buyer (canCreateAnyway false): Use them, or decline. An ID holder outside the
 * viewer's buyers is never merged into a match they can see (that would name them): that match
 * is closed too, and the ID match stands apart as "someone".
 */
export async function applicationMatches(
  db: DbOrTx,
  ctx: Ctx,
  source: MatchSource,
  seesKyc: boolean,
): Promise<ApplicationMatch[]> {
  const found = await findMatches(db, ctx, {
    phone: source.phone,
    email: source.email,
    rcNumber: source.kind === 'company' ? source.rcNumber : null,
  })
  const out: Draft[] = found.map((m) => ({
    ...m,
    matchedOn: [...m.matchedOn],
  }))
  if (seesKyc && source.kind === 'individual' && source.idNumberHash) {
    for (const holder of await idHolder(db, ctx, source.idNumberHash)) {
      const known = out.find((m) => m.id === holder.id)
      if (!holder.inScope) {
        if (known) {
          known.canOpen = false
          known.canCreateAnyway = false
        }
        out.push({ ...someoneWithThisId, matchedOn: ['id'] })
        continue
      }
      if (known) {
        known.matchedOn.push('id')
        known.canCreateAnyway = false
        continue
      }
      const roles = visibleRoles(ctx, holder.roles)
      out.push({
        id: holder.id,
        name: holder.name,
        kind: holder.kind,
        matchedOn: ['id'],
        roles,
        buyerSince: holder.buyerSince.toISOString(),
        buyerArchived: false,
        canOpen: roles.length > 0,
        canCreateAnyway: false,
      })
    }
  }
  return out.map(shown)
}
