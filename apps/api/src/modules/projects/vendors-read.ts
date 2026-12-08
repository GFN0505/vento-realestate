import {
  addDays,
  Decimal,
  EXPIRY_WARNING_DAYS,
  hasHistory,
  hasPermission,
  isVendorRole,
  lagosTodayIso,
  type listVendorsInput,
  type RegistrationBody,
  type RegistrationSummary,
  registrationState,
  type VendorDetail,
  type VendorOption,
  type VendorRegistration,
  type VendorRow,
  type VendorScorecard,
  type vendorOptionsInput,
} from '@vento/shared'
import { and, asc, eq, ilike, inArray, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { runQueries } from '@/db/run-queries'
import { contacts, users, vendorProfiles, vendorRegistrations } from '@/db/schema'
import { likePattern } from '@/lib/like'
import { pageOffset, toPage } from '@/lib/paginate'
import { recentPosOf } from './po-read'
import { projectScope } from './project-access'
import { loadVendor, type VendorRecord, vendorJoin } from './vendors-access'

// The vendors list, profile and picker (plan §5). Registrations' states are worked out from the
// Lagos day passed in (tests pin it). Scorecards and open POs come from vendorStats, one grouped
// read per page, counted over projects in the viewer's scope only.

type ReadCtx = Pick<ServiceContext, 'organizationId' | 'member'>

/** What the vendor's POs say, in the viewer's scope (plan §2 *Scorecard*, §6 *Scope*). */
export type VendorStats = { scorecard: VendorScorecard; openPos: VendorRow['openPos'] }

const NO_STATS: VendorStats = {
  scorecard: {
    basedOn: 0,
    onTimePercent: null,
    priceVsLibraryPercent: null,
    acceptedPercent: null,
  },
  openPos: { count: 0, total: '0.00' },
}

const OPEN_OR_WAITING = sql`(po.status in ('approved', 'partially_received') or (po.status = 'draft'
  and exists (select 1 from approval_requests ar where ar.organization_id = po.organization_id
    and ar.action_key = 'projects.po.approve' and ar.subject_type = 'purchase_order'
    and ar.subject_id = po.id and ar.status = 'pending')))`

const ISSUED = sql`po.status in ('approved', 'partially_received', 'received', 'closed')`

/**
 * The PO (`po`) is on a project in the viewer's scope. A subquery, so projectScope's columns
 * resolve to `projects` whether or not Drizzle qualifies them.
 */
export const inScope = (ctx: ReadCtx) =>
  sql`exists (select 1 from projects where projects.organization_id = po.organization_id
    and projects.id = po.project_id and ${projectScope(ctx)})`

type StatsRow = {
  vendor_id: string
  open_count: number
  open_total: string
  based_on: number
  price: string | null
  on_time: string | null
  accepted: string | null
}

const percentText = (v: string | null) => (v === null ? null : new Decimal(v).toFixed(1))

/**
 * Each vendor's scorecard and open POs over the projects in the viewer's scope (plan §2
 * *Scorecard*, §6 *Scope*), in one grouped read for the page. Open POs are approved or partly
 * received ones and drafts waiting for approval. The scorecard is based on issued POs (not
 * cancelled) with at least one delivery that wasn't reversed. On time is the share of those
 * deliveries received on or before the PO's deliver-by date; accepted is Σ accepted ÷ Σ
 * (accepted + rejected) on them; price compares those POs' lines' rates with the library rate
 * captured at approval (Σ amount × (rate ÷ library − 1) ÷ Σ amount). Measures stay null under
 * SCORECARD_MIN_POS.
 */
export async function vendorStats(
  db: DbOrTx,
  ctx: ReadCtx,
  vendorIds: readonly string[],
): Promise<Map<string, VendorStats>> {
  if (vendorIds.length === 0) return new Map()
  const ids = sql.join(
    vendorIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const { rows } = await db.execute<StatsRow>(sql`
    with scoped as (
      select po.id, po.vendor_id, po.total, po.deliver_by, ${OPEN_OR_WAITING} as open,
        ${ISSUED} as issued
      from purchase_orders po
      where po.organization_id = ${ctx.organizationId} and po.vendor_id in (${ids})
        and ${inScope(ctx)}
    ), price as (
      select s.vendor_id,
        round(100 * sum(l.amount * (l.rate / l.library_rate - 1)) / nullif(sum(l.amount), 0), 1)
          as price
      from scoped s
      join purchase_order_lines l on l.organization_id = ${ctx.organizationId}
        and l.purchase_order_id = s.id
      where s.issued and l.library_rate is not null
        and exists (select 1 from goods_receipts gr
          where gr.organization_id = ${ctx.organizationId} and gr.purchase_order_id = s.id
            and gr.reversed_at is null)
      group by s.vendor_id
    ), deliveries as (
      select s.vendor_id, s.id as po_id, gr.id as receipt_id,
        gr.received_on <= s.deliver_by as on_time
      from scoped s
      join goods_receipts gr on gr.organization_id = ${ctx.organizationId}
        and gr.purchase_order_id = s.id and gr.reversed_at is null
      where s.issued
    ), timing as (
      select d.vendor_id, count(distinct d.po_id)::int as delivered,
        round(100.0 * count(*) filter (where d.on_time) / count(*), 1) as on_time
      from deliveries d
      group by d.vendor_id
    ), quality as (
      select d.vendor_id,
        round(100 * sum(gl.quantity_accepted)
          / nullif(sum(gl.quantity_accepted + gl.quantity_rejected), 0), 1) as accepted
      from deliveries d
      join goods_receipt_lines gl on gl.organization_id = ${ctx.organizationId}
        and gl.receipt_id = d.receipt_id
      group by d.vendor_id
    )
    select s.vendor_id, (count(*) filter (where s.open))::int as open_count,
      coalesce(sum(s.total) filter (where s.open), 0)::numeric(14, 2)::text as open_total,
      coalesce(max(t.delivered), 0)::int as based_on, max(p.price)::text as price,
      max(t.on_time)::text as on_time, max(q.accepted)::text as accepted
    from scoped s
    left join price p on p.vendor_id = s.vendor_id
    left join timing t on t.vendor_id = s.vendor_id
    left join quality q on q.vendor_id = s.vendor_id
    group by s.vendor_id`)
  const byVendor = new Map(rows.map((r) => [r.vendor_id, r]))
  return new Map(
    vendorIds.map((id) => {
      const r = byVendor.get(id)
      if (!r) return [id, NO_STATS]
      const enough = hasHistory({ basedOn: r.based_on })
      return [
        id,
        {
          scorecard: {
            basedOn: r.based_on,
            onTimePercent: enough ? percentText(r.on_time) : null,
            priceVsLibraryPercent: enough ? percentText(r.price) : null,
            acceptedPercent: enough ? percentText(r.accepted) : null,
          },
          openPos: { count: r.open_count, total: r.open_total },
        },
      ]
    }),
  )
}

/** Open or waiting POs to this vendor anywhere in the organization (archive refuses them). */
export async function openPoCount(
  db: DbOrTx,
  organizationId: string,
  vendorId: string,
): Promise<number> {
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from purchase_orders po
    where po.organization_id = ${organizationId} and po.vendor_id = ${vendorId}
      and ${OPEN_OR_WAITING}`)
  return rows[0]?.n ?? 0
}

type CurrentRow = {
  id: string
  contact_id: string
  body: RegistrationBody
  body_other: string | null
  number: string
  expires_on: string
}

/**
 * Each vendor's registration that matters most: of the current ones (the latest expiry per body
 * that isn't removed), the one expiring first, so an expired COREN shows before a valid ARCON.
 */
export async function currentRegistrations(
  db: DbOrTx,
  organizationId: string,
  vendorIds: readonly string[],
  today: string,
): Promise<Map<string, RegistrationSummary>> {
  if (vendorIds.length === 0) return new Map()
  const ids = sql.join(
    vendorIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const { rows } = await db.execute<CurrentRow>(sql`
    select distinct on (r.contact_id, r.body, lower(coalesce(r.body_other, '')))
      r.id, r.contact_id, r.body, r.body_other, r.number, r.expires_on::text as expires_on
    from vendor_registrations r
    where r.organization_id = ${organizationId} and r.contact_id in (${ids})
      and r.removed_at is null
    order by r.contact_id, r.body, lower(coalesce(r.body_other, '')), r.expires_on desc,
      r.created_at desc`)
  const out = new Map<string, RegistrationSummary>()
  for (const r of rows) {
    const held = out.get(r.contact_id)
    if (held && held.expiresOn <= r.expires_on) continue
    out.set(r.contact_id, {
      id: r.id,
      body: r.body,
      bodyOther: r.body_other,
      number: r.number,
      expiresOn: r.expires_on,
      state: registrationState(r.expires_on, today),
    })
  }
  return out
}

/** A current registration (the newest expiry for its body, not removed) matching `when`. */
function hasCurrentRegistration(when: SQL): SQL {
  return sql`exists (select 1 from vendor_registrations r
    where r.organization_id = ${qualified(contacts.organizationId)}
      and r.contact_id = ${qualified(contacts.id)} and r.removed_at is null and ${when}
      and not exists (select 1 from vendor_registrations n
        where n.organization_id = r.organization_id and n.contact_id = r.contact_id
          and n.body = r.body
          and lower(coalesce(n.body_other, '')) = lower(coalesce(r.body_other, ''))
          and n.removed_at is null and n.expires_on > r.expires_on))`
}

function registrationFilter(
  state: 'expiring' | 'expired' | undefined,
  today: string,
): SQL | undefined {
  if (state === 'expired') return hasCurrentRegistration(sql`r.expires_on < ${today}::date`)
  if (state === 'expiring') {
    const last = addDays(today, EXPIRY_WARNING_DAYS)
    return hasCurrentRegistration(sql`r.expires_on between ${today}::date and ${last}::date`)
  }
  return undefined
}

type BaseRow = Pick<
  VendorRecord,
  'id' | 'name' | 'kind' | 'roles' | 'trades' | 'vatRegistered' | 'archivedAt'
>

/** Rows for a page of vendors: their registrations and stats in one read each. */
async function vendorRows(
  db: DbOrTx,
  ctx: ReadCtx,
  rows: readonly BaseRow[],
  today: string,
): Promise<VendorRow[]> {
  const ids = rows.map((r) => r.id)
  const [registrations, stats] = await runQueries(db, [
    () => currentRegistrations(db, ctx.organizationId, ids, today),
    () => vendorStats(db, ctx, ids),
  ])
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    roles: r.roles.filter(isVendorRole),
    trades: r.trades,
    vatRegistered: r.vatRegistered,
    registration: registrations.get(r.id) ?? null,
    ...(stats.get(r.id) ?? NO_STATS),
    archivedAt: r.archivedAt?.toISOString() ?? null,
  }))
}

const listColumns = {
  id: contacts.id,
  name: contacts.name,
  kind: contacts.kind,
  roles: contacts.roles,
  trades: vendorProfiles.trades,
  vatRegistered: contacts.vatRegistered,
  archivedAt: vendorProfiles.archivedAt,
}

const byName = [asc(sql`lower(${contacts.name})`), asc(contacts.id)]

/** The vendors list: live ones (or archived), by role, registration chip and name or RC search. */
export async function listVendors(
  ctx: ServiceContext,
  input: z.output<typeof listVendorsInput>,
  today: string = lagosTodayIso(),
): Promise<{ items: VendorRow[]; page: number; pageSize: number; total: number }> {
  const where = and(
    eq(contacts.organizationId, ctx.organizationId),
    input.archived ? isNotNull(vendorProfiles.archivedAt) : isNull(vendorProfiles.archivedAt),
    input.role ? sql`${contacts.roles} @> array[${input.role}]::contact_role[]` : undefined,
    input.search
      ? or(
          ilike(contacts.name, likePattern(input.search)),
          ilike(contacts.rcNumber, likePattern(input.search)),
        )
      : undefined,
    registrationFilter(input.registration, today),
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select(listColumns)
        .from(contacts)
        .innerJoin(vendorProfiles, vendorJoin)
        .where(where)
        .orderBy(...byName)
        .limit(limit)
        .offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(contacts)
        .innerJoin(vendorProfiles, vendorJoin)
        .where(where),
  ])
  return toPage(await vendorRows(ctx.db, ctx, rows, today), input, count?.n ?? 0)
}

const addedBy = alias(users, 'added_by')
const removedBy = alias(users, 'removed_by')

/** Every registration of a vendor, current ones first by expiry, then the rest newest first. */
async function registrationsOf(
  db: DbOrTx,
  organizationId: string,
  vendorId: string,
  today: string,
): Promise<VendorRegistration[]> {
  const rows = await db
    .select({
      id: vendorRegistrations.id,
      body: vendorRegistrations.body,
      bodyOther: vendorRegistrations.bodyOther,
      number: vendorRegistrations.number,
      expiresOn: vendorRegistrations.expiresOn,
      certificateFileId: vendorRegistrations.certificateFileId,
      addedByName: addedBy.name,
      createdAt: vendorRegistrations.createdAt,
      removedAt: vendorRegistrations.removedAt,
      removedReason: vendorRegistrations.removedReason,
      removedByName: removedBy.name,
    })
    .from(vendorRegistrations)
    .innerJoin(addedBy, eq(addedBy.id, vendorRegistrations.addedByUserId))
    .leftJoin(removedBy, eq(removedBy.id, vendorRegistrations.removedByUserId))
    .where(
      and(
        eq(vendorRegistrations.organizationId, organizationId),
        eq(vendorRegistrations.contactId, vendorId),
      ),
    )
  // The current one per body: the latest expiry not removed (then the latest added).
  const key = (r: (typeof rows)[number]) => `${r.body}:${(r.bodyOther ?? '').toLowerCase()}`
  const current = new Map<string, (typeof rows)[number]>()
  for (const r of rows) {
    if (r.removedAt) continue
    const held = current.get(key(r))
    if (
      !held ||
      r.expiresOn > held.expiresOn ||
      (r.expiresOn === held.expiresOn && r.createdAt > held.createdAt)
    ) {
      current.set(key(r), r)
    }
  }
  const isCurrent = (r: (typeof rows)[number]) => current.get(key(r)) === r
  return rows
    .map((r) => ({
      id: r.id,
      body: r.body,
      bodyOther: r.bodyOther,
      number: r.number,
      expiresOn: r.expiresOn,
      state: registrationState(r.expiresOn, today),
      current: isCurrent(r),
      certificateFileId: r.certificateFileId,
      addedBy: { name: r.addedByName },
      addedAt: r.createdAt.toISOString(),
      removed:
        r.removedAt && r.removedReason
          ? {
              reason: r.removedReason,
              byName: r.removedByName ?? 'Someone',
              at: r.removedAt.toISOString(),
            }
          : null,
    }))
    .sort((a, b) => {
      if (a.current !== b.current) return a.current ? -1 : 1
      if (a.current) return a.expiresOn.localeCompare(b.expiresOn)
      return b.addedAt.localeCompare(a.addedAt)
    })
}

/** The vendor profile: its row, details, registrations and what the viewer may do. */
export async function vendorDetail(
  db: DbOrTx,
  ctx: ReadCtx,
  id: string,
  today: string = lagosTodayIso(),
): Promise<VendorDetail> {
  const v = await loadVendor(db, ctx, id)
  const [row] = await vendorRows(db, ctx, [v], today)
  if (!row) throw new Error('vendor row missing')
  const perms = ctx.member.permissions
  // Owner decision B (plan §6): vendors are shared by every company and project, so changing one
  // needs access to all of them; anyone who can create may still add one.
  const whole = ctx.member.entityIds === null && ctx.member.projectIds === null
  return {
    ...row,
    phone: v.phone,
    email: v.email,
    address: v.address,
    rcNumber: v.rcNumber,
    tin: v.tin,
    paymentTerms: v.paymentTerms,
    registrations: await registrationsOf(db, ctx.organizationId, v.id, today),
    recentPos: await recentPosOf(db, ctx, v.id),
    version: v.version,
    can: {
      edit: whole && hasPermission(perms, 'projects', 'edit'),
      archive: whole && hasPermission(perms, 'projects', 'delete'),
    },
  }
}

export async function getVendor(ctx: ServiceContext, id: string): Promise<VendorDetail> {
  return vendorDetail(ctx.db, ctx, id)
}

type LatestRow = { vendor_id: string; material_id: string; rate: string; rate_on: string }

/** Each vendor's latest live rate per material, for the asked-for materials only. */
export async function vendorLatestRates(
  db: DbOrTx,
  organizationId: string,
  vendorIds: readonly string[],
  materialIds: readonly string[],
): Promise<Map<string, VendorOption['latest']>> {
  const out = new Map<string, VendorOption['latest']>()
  if (vendorIds.length === 0 || materialIds.length === 0) return out
  const list = (ids: readonly string[]) =>
    sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )
  const { rows } = await db.execute<LatestRow>(sql`
    select distinct on (r.vendor_id, r.material_id)
      r.vendor_id, r.material_id, r.rate::text as rate, r.rate_on::text as rate_on
    from material_rates r
    where r.organization_id = ${organizationId} and r.vendor_id in (${list(vendorIds)})
      and r.material_id in (${list(materialIds)}) and r.withdrawn_at is null
    order by r.vendor_id, r.material_id, r.rate_on desc, r.created_at desc`)
  for (const r of rows) {
    const held = out.get(r.vendor_id) ?? []
    held.push({ materialId: r.material_id, rate: r.rate, rateOn: r.rate_on })
    out.set(r.vendor_id, held)
  }
  return out
}

/** Picker options for these vendors, in the order given: registration, scorecard, latest rates. */
export async function vendorOptionsFor(
  db: DbOrTx,
  ctx: ReadCtx,
  vendorIds: readonly string[],
  materialIds: readonly string[],
  today: string,
): Promise<VendorOption[]> {
  if (vendorIds.length === 0) return []
  const [rows, registrations, stats, latest] = await runQueries(db, [
    () =>
      db
        .select({
          id: contacts.id,
          name: contacts.name,
          vatRegistered: contacts.vatRegistered,
          hasTin: sql<boolean>`${contacts.tin} is not null`,
        })
        .from(contacts)
        .innerJoin(vendorProfiles, vendorJoin)
        .where(
          and(
            eq(contacts.organizationId, ctx.organizationId),
            inArray(contacts.id, [...vendorIds]),
          ),
        ),
    () => currentRegistrations(db, ctx.organizationId, vendorIds, today),
    () => vendorStats(db, ctx, vendorIds),
    () => vendorLatestRates(db, ctx.organizationId, vendorIds, materialIds),
  ])
  const byId = new Map(rows.map((r) => [r.id, r]))
  return vendorIds.flatMap((id) => {
    const r = byId.get(id)
    if (!r) return []
    return [
      {
        ...r,
        registration: registrations.get(id) ?? null,
        scorecard: (stats.get(id) ?? NO_STATS).scorecard,
        latest: latest.get(id) ?? [],
      },
    ]
  })
}

/** Live vendors for the PO and quote pickers, by name, with their latest rates. */
export async function vendorOptions(
  ctx: ServiceContext,
  input: z.output<typeof vendorOptionsInput>,
  today: string = lagosTodayIso(),
): Promise<{ items: VendorOption[]; page: number; pageSize: number; total: number }> {
  const where = and(
    eq(contacts.organizationId, ctx.organizationId),
    isNull(vendorProfiles.archivedAt),
    input.search ? ilike(contacts.name, likePattern(input.search)) : undefined,
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          id: contacts.id,
          name: contacts.name,
          vatRegistered: contacts.vatRegistered,
          hasTin: sql<boolean>`${contacts.tin} is not null`,
        })
        .from(contacts)
        .innerJoin(vendorProfiles, vendorJoin)
        .where(where)
        .orderBy(...byName)
        .limit(limit)
        .offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(contacts)
        .innerJoin(vendorProfiles, vendorJoin)
        .where(where),
  ])
  const ids = rows.map((r) => r.id)
  const [registrations, stats, latest] = await runQueries(ctx.db, [
    () => currentRegistrations(ctx.db, ctx.organizationId, ids, today),
    () => vendorStats(ctx.db, ctx, ids),
    () => vendorLatestRates(ctx.db, ctx.organizationId, ids, input.materialIds ?? []),
  ])
  const items = rows.map((r) => ({
    ...r,
    registration: registrations.get(r.id) ?? null,
    scorecard: (stats.get(r.id) ?? NO_STATS).scorecard,
    latest: latest.get(r.id) ?? [],
  }))
  return toPage(items, input, count?.n ?? 0)
}
