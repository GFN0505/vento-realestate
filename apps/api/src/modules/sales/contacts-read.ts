import {
  auditFieldChanges,
  auditWhat,
  type ContactDetail,
  type ContactRole,
  type ContactRow,
  type ContactSegment,
  type contactActivityInput,
  hasPermission,
  type listContactsInput,
  OTHER_DETAILS_CHANGED,
  VENDOR_ROLES,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, or, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { auditEvents, buyerProfiles, contacts, vendorProfiles } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { likePattern } from '@/lib/like'
import { pageOffset, toPage } from '@/lib/paginate'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'
import {
  canSeeRole,
  rolesInView,
  sharedFieldsLocked,
  visibleRoles,
} from '@/modules/contacts/contact-edit-rights'
import { buyerScope } from './buyer-access'

// The Contacts directory and contact profile (Sales slice 2 plan §8, owner answer 9): one list of
// everyone the viewer may see through a role, and one profile per person. A contact with no role
// the viewer may see doesn't exist to them (NOT_FOUND), whatever the id.

type ReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

const roleArray = (roles: readonly ContactRole[]) =>
  sql`array[${sql.join(
    roles.map((r) => sql`${r}`),
    sql`, `,
  )}]::contact_role[]`

/** Contacts holding a role the viewer may see (none: nothing). */
function inView(ctx: ReadCtx): SQL {
  const roles = rolesInView(ctx)
  return roles.length ? sql`${contacts.roles} && ${roleArray(roles)}` : sql`false`
}

/** Name, email or phone: digits typed match the phone key wherever they fall. */
export function contactSearch(q: string | undefined): SQL | undefined {
  if (!q) return undefined
  const pattern = likePattern(q)
  const digits = q.replace(/\D/g, '').replace(/^0+/, '')
  return or(
    sql`${contacts.name} ilike ${pattern}`,
    sql`${contacts.email} ilike ${pattern}`,
    digits.length >= 3 ? sql`${contacts.phoneKey} like ${likePattern(digits)}` : undefined,
  )
}

const asSegment = (v: string | null) => v as ContactSegment | null

export async function listContacts(
  ctx: ReadCtx,
  input: z.output<typeof listContactsInput>,
): Promise<{ items: ContactRow[]; page: number; pageSize: number; total: number }> {
  const role = input.role
  if (role && !canSeeRole(ctx, role)) return toPage([], input, 0)
  const where = and(
    eq(contacts.organizationId, ctx.organizationId),
    inView(ctx),
    role ? sql`${contacts.roles} @> ${roleArray([role])}` : undefined,
    contactSearch(input.q),
  )
  const order =
    input.sort === 'updated'
      ? [input.dir === 'asc' ? asc(contacts.updatedAt) : desc(contacts.updatedAt)]
      : [
          input.dir === 'asc'
            ? asc(sql`lower(${contacts.name})`)
            : desc(sql`lower(${contacts.name})`),
        ]
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          id: contacts.id,
          name: contacts.name,
          kind: contacts.kind,
          roles: contacts.roles,
          phone: contacts.phone,
          email: contacts.email,
          country: contacts.country,
          segment: contacts.segment,
          updatedAt: contacts.updatedAt,
        })
        .from(contacts)
        .where(where)
        .orderBy(...order, asc(contacts.id))
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(contacts).where(where),
  ])
  const items = rows.map((r) => ({
    ...r,
    roles: visibleRoles(ctx, r.roles),
    segment: asSegment(r.segment),
    updatedAt: r.updatedAt.toISOString(),
  }))
  return toPage(items, input, count?.n ?? 0)
}

/** The contact profile; NOT_FOUND when no role of it is the viewer's to see. */
export async function contactDetail(db: DbOrTx, ctx: ReadCtx, id: string): Promise<ContactDetail> {
  const [row] = await db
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
      segment: contacts.segment,
      version: contacts.version,
      createdAt: contacts.createdAt,
      buyerSince: buyerProfiles.createdAt,
      buyerArchivedAt: buyerProfiles.archivedAt,
      buyerInScope: sql<boolean>`${buyerScope(ctx)}`,
      trades: vendorProfiles.trades,
      vendorArchivedAt: vendorProfiles.archivedAt,
    })
    .from(contacts)
    .leftJoin(
      buyerProfiles,
      and(
        eq(buyerProfiles.organizationId, contacts.organizationId),
        eq(buyerProfiles.contactId, contacts.id),
      ),
    )
    .leftJoin(
      vendorProfiles,
      and(
        eq(vendorProfiles.organizationId, contacts.organizationId),
        eq(vendorProfiles.contactId, contacts.id),
      ),
    )
    .where(and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.id, id), inView(ctx)))
  if (!row) throw notFound()
  const roles = visibleRoles(ctx, row.roles)
  const can = (action: 'create' | 'edit' | 'delete') =>
    hasPermission(ctx.member.permissions, 'sales', action)
  const isBuyer = row.buyerSince !== null && row.buyerInScope
  const archived = row.buyerArchivedAt !== null
  const showVendor =
    row.trades !== null && roles.some((r) => (VENDOR_ROLES as readonly string[]).includes(r))
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    roles,
    phone: row.phone,
    email: row.email,
    address: row.address,
    rcNumber: row.rcNumber,
    country: row.country,
    city: row.city,
    timeZone: row.timeZone,
    segment: asSegment(row.segment),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    buyer:
      isBuyer && row.buyerSince
        ? {
            since: row.buyerSince.toISOString(),
            archivedAt: row.buyerArchivedAt?.toISOString() ?? null,
            can: {
              edit: can('edit') && !archived,
              archive: can('delete') && !archived,
              restore: can('delete') && archived,
            },
            sharedFieldsLocked: sharedFieldsLocked(ctx, row),
          }
        : null,
    vendor:
      showVendor && row.trades
        ? { trades: row.trades, archivedAt: row.vendorArchivedAt?.toISOString() ?? null }
        : null,
    can: { addBuyerRole: can('create') && row.buyerSince === null },
  }
}

/** KYC events and their document links: only for people with Compliance view. */
const KYC_EVENTS = sql`(${auditEvents.action} like 'sales.kyc.%' or ${auditEvents.action} = 'sales.file.link_issued')`

/** A contact's Activity: its buyer events (and vendor ones for people who see vendors). */
export async function contactActivity(ctx: ReadCtx, input: z.output<typeof contactActivityInput>) {
  const detail = await contactDetail(ctx.db, ctx, input.id)
  const types = [
    ...(detail.roles.includes('buyer') ? ['buyer'] : []),
    ...(detail.vendor ? ['vendor'] : []),
  ]
  if (types.length === 0) return toPage([], input, 0)
  const where = and(
    eq(auditEvents.organizationId, ctx.organizationId),
    inArray(auditEvents.targetType, types),
    eq(auditEvents.targetId, input.id),
    hasPermission(ctx.member.permissions, 'compliance', 'view')
      ? undefined
      : sql`not ${KYC_EVENTS}`,
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          id: auditEvents.id,
          at: auditEvents.createdAt,
          actorUserId: auditEvents.actorUserId,
          actorName: auditEvents.actorName,
          actorStanding: ACTOR_STANDING,
          action: auditEvents.action,
          before: auditEvents.before,
          after: auditEvents.after,
          metadata: auditEvents.metadata,
        })
        .from(auditEvents)
        .where(where)
        .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(auditEvents).where(where),
  ])
  const asJson = (v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  const items = rows.map((r) => ({
    id: r.id,
    at: r.at.toISOString(),
    actor: actorFor(r),
    action: r.action,
    // Without the label: the page is the contact.
    what: auditWhat(r.action, { targetLabel: null, metadata: asJson(r.metadata) }),
    changes: auditFieldChanges(asJson(r.before), asJson(r.after)).filter(
      (c) => c.label === OTHER_DETAILS_CHANGED || c.before !== c.after,
    ),
  }))
  return toPage(items, input, count?.n ?? 0)
}
