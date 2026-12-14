import {
  type ApplicationAnswers,
  type ApplicationDetail,
  type ApplicationList,
  type ApplicationRow,
  type ApplicationsToReviewCount,
  applicationAnswers,
  applicationRef,
  type applicationsToReviewCountInput,
  type FormSnapshot,
  formSnapshot,
  hasPermission,
  lagosTodayIso,
  type listApplicationsInput,
  maskIdNumber,
} from '@vento/shared'
import { and, asc, desc, eq, ilike, isNull, or, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import {
  paymentPlanTemplates,
  projects,
  salesApplicationDetails,
  salesApplications,
  units,
  unitTypes,
  users,
} from '@/db/schema'
import { logger } from '@/lib/logger'
import { pageOffset } from '@/lib/paginate'
import { applicationScope, canSendAgain, liveStatus, loadApplication } from './application-access'
import { interestFacts, interestLabel } from './application-interest'
import { applicationMatches } from './matches'

// The Applications list and the review (plan §4–§5). Scoped by company and project
// (applicationScope); a row's applicant is what they typed, else the name the link was sent to.
// The KYC part needs Compliance view; the ID number is never read here, only its last four.

type ReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

const a = salesApplications
const d = salesApplicationDetails
const replacement = alias(salesApplications, 'replacement')
const sentBy = alias(users, 'sent_by')

/** Submitted ones read their applicant's choice; a link not yet answered reads what it named. */
const chosen = (detail: SQL, prefill: SQL) =>
  sql`case when ${d.id} is not null then ${detail} else ${prefill} end`
const interestUnitId = chosen(sql`${d.interestUnitId}`, sql`${a.prefillUnitId}`)
const interestTypeId = chosen(sql`${d.interestUnitTypeId}`, sql`${a.prefillUnitTypeId}`)
const interestPlanId = chosen(sql`${d.interestPlanTemplateId}`, sql`${a.prefillPlanTemplateId}`)
const applicantName = sql<string | null>`coalesce(${d.name}, ${a.prefillName})`

const rowColumns = {
  id: a.id,
  number: a.number,
  status: a.status,
  entityId: a.entityId,
  projectId: a.projectId,
  projectName: projects.name,
  applicantName,
  unitNumber: units.number,
  typeName: unitTypes.name,
  planName: paymentPlanTemplates.name,
  createdAt: a.createdAt,
  sentByName: sentBy.name,
  expiresAt: a.expiresAt,
  submittedAt: a.submittedAt,
  decidedAt: a.decidedAt,
  withdrawnReason: a.withdrawnReason,
  erasedAt: a.erasedAt,
  erasedReason: a.erasedReason,
  replacedById: replacement.id,
  replacedByNumber: replacement.number,
}

function from(db: DbOrTx) {
  return db
    .select(rowColumns)
    .from(a)
    .innerJoin(
      projects,
      and(eq(projects.organizationId, a.organizationId), eq(projects.id, a.projectId)),
    )
    .innerJoin(sentBy, eq(sentBy.id, a.sentByUserId))
    .leftJoin(d, and(eq(d.organizationId, a.organizationId), eq(d.applicationId, a.id)))
    .leftJoin(
      units,
      and(eq(units.organizationId, a.organizationId), sql`${units.id} = ${interestUnitId}`),
    )
    .leftJoin(
      unitTypes,
      and(eq(unitTypes.organizationId, a.organizationId), sql`${unitTypes.id} = ${interestTypeId}`),
    )
    .leftJoin(
      paymentPlanTemplates,
      and(
        eq(paymentPlanTemplates.organizationId, a.organizationId),
        sql`${paymentPlanTemplates.id} = ${interestPlanId}`,
      ),
    )
    .leftJoin(
      replacement,
      and(
        eq(replacement.organizationId, a.organizationId),
        eq(replacement.replacesApplicationId, a.id),
      ),
    )
}

type RawRow = Awaited<ReturnType<ReturnType<typeof from>['where']>>[number]

function toRow(r: RawRow, now: Date): ApplicationRow {
  const label = interestLabel(r.unitNumber ?? r.typeName ?? null, r.planName ?? null)
  return {
    id: r.id,
    number: applicationRef(r.number),
    status: liveStatus(r, now),
    applicantName: r.applicantName,
    project: { id: r.projectId, name: r.projectName },
    entityId: r.entityId,
    interest: label === '' ? null : label,
    sentAt: r.createdAt.toISOString(),
    sentByName: r.sentByName,
    expiresAt: r.expiresAt.toISOString(),
    submittedAt: r.submittedAt?.toISOString() ?? null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    withdrawnReason: r.withdrawnReason,
    replacedBy:
      r.replacedById && r.replacedByNumber
        ? { id: r.replacedById, number: applicationRef(r.replacedByNumber) }
        : null,
    erasedAt: r.erasedAt?.toISOString() ?? null,
    erasedReason: r.erasedReason,
  }
}

/** The chip's statuses as they read now: a `sent` link past its expiry is Expired. */
function chipCondition(
  chip: z.output<typeof listApplicationsInput>['chip'],
  now: Date,
): SQL | undefined {
  const at = sql`${now.toISOString()}::timestamptz`
  switch (chip) {
    case 'to_review':
      // A submission erased after 90 days unreviewed waits for nothing (owner, 14 Dec 2026).
      return toReviewCondition()
    case 'sent':
      return and(eq(a.status, 'sent'), sql`${a.expiresAt} > ${at}`)
    case 'expired':
      return or(eq(a.status, 'expired'), and(eq(a.status, 'sent'), sql`${a.expiresAt} <= ${at}`))
    case 'accepted':
      return eq(a.status, 'accepted')
    case 'declined':
      return eq(a.status, 'declined')
    default:
      return undefined
  }
}

/** "APP-0031", "31" or an applicant's name (what they typed, else the name it was sent to). */
function searchCondition(q: string | undefined): SQL | undefined {
  if (!q) return undefined
  const digits = q.replace(/^app-?/i, '')
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  return or(
    /^\d{1,9}$/.test(digits) ? eq(a.number, Number(digits)) : undefined,
    ilike(applicantName, like),
  )
}

/** Submitted and waiting: the To review chip (an erased one waits for nothing). */
const toReviewCondition = (): SQL => and(eq(a.status, 'submitted'), isNull(a.erasedAt)) as SQL

/** The list's scope and its project and company filters, without the chip or search. */
function listFilters(
  ctx: Pick<ReadCtx, 'organizationId' | 'member'>,
  input: { projectId?: string | undefined; entityId?: string | undefined },
): SQL | undefined {
  return and(
    applicationScope(ctx),
    input.projectId ? eq(a.projectId, input.projectId) : undefined,
    input.entityId ? eq(a.entityId, input.entityId) : undefined,
  )
}

export async function listApplications(
  ctx: ReadCtx,
  input: z.output<typeof listApplicationsInput>,
  now: Date = new Date(),
): Promise<ApplicationList> {
  const filters = listFilters(ctx, input)
  const where = and(filters, chipCondition(input.chip, now), searchCondition(input.q))
  const dir = input.dir === 'asc' ? asc : desc
  const order =
    input.sort === 'applicant'
      ? dir(sql`lower(${applicantName})`)
      : input.sort === 'submitted'
        ? sql`${a.submittedAt} ${sql.raw(input.dir === 'asc' ? 'asc' : 'desc')} nulls last`
        : dir(a.createdAt)
  const { limit, offset } = pageOffset(input)
  const [rows, [count], [review]] = await runQueries(ctx.db, [
    () => from(ctx.db).where(where).orderBy(order, desc(a.number)).limit(limit).offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(a)
        .leftJoin(d, and(eq(d.organizationId, a.organizationId), eq(d.applicationId, a.id)))
        .where(where),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(a)
        .where(and(filters, toReviewCondition())),
  ])
  return {
    items: rows.map((r) => toRow(r, now)),
    page: input.page,
    pageSize: input.pageSize,
    total: count?.n ?? 0,
    toReview: review?.n ?? 0,
  }
}

/** The tab's badge: the list's To review count alone, reading no applicant (one indexed count). */
export async function applicationsToReviewCount(
  ctx: ReadCtx,
  input: z.output<typeof applicationsToReviewCountInput>,
): Promise<ApplicationsToReviewCount> {
  const [row] = await ctx.db
    .select({ n: sql<number>`count(*)::int` })
    .from(a)
    .where(and(listFilters(ctx, input), toReviewCondition()))
  return { count: row?.n ?? 0 }
}

/** One row as the list shows it (Send, Send again and Withdraw answer with it). */
export async function applicationRowOf(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  id: string,
  now: Date = new Date(),
): Promise<ApplicationRow> {
  const [row] = await from(db).where(and(applicationScope(ctx), eq(a.id, id)))
  if (!row) throw new Error('applicationRowOf: the row in scope vanished')
  return toRow(row, now)
}

/** Stored JSON read back through its schema; a row that doesn't parse is logged and left out. */
function parsed<T>(schema: z.ZodType<T>, value: unknown, what: string, id: string): T | null {
  if (value === null || value === undefined) return null
  const r = schema.safeParse(value)
  if (r.success) return r.data
  logger.error('application_json_unreadable', { applicationId: id, what })
  return null
}

/** The review: everything submitted (the ID masked), the link's facts and what the viewer can do. */
export async function getApplication(
  ctx: ReadCtx,
  id: string,
  now: Date = new Date(),
): Promise<ApplicationDetail> {
  const app = await loadApplication(ctx.db, ctx, id)
  return applicationDetailOf(ctx.db, ctx, app.id, now)
}

export async function applicationDetailOf(
  db: DbOrTx,
  ctx: Omit<ReadCtx, 'db'>,
  id: string,
  now: Date = new Date(),
): Promise<ApplicationDetail> {
  const decidedBy = alias(users, 'decided_by')
  const withdrawnBy = alias(users, 'withdrawn_by')
  const replaces = alias(salesApplications, 'replaces')
  const [row] = await db
    .select({
      app: a,
      projectName: projects.name,
      sentByName: sentBy.name,
      decidedByName: decidedBy.name,
      withdrawnByName: withdrawnBy.name,
      replacesNumber: replaces.number,
      replacedById: replacement.id,
      replacedByNumber: replacement.number,
    })
    .from(a)
    .innerJoin(
      projects,
      and(eq(projects.organizationId, a.organizationId), eq(projects.id, a.projectId)),
    )
    .innerJoin(sentBy, eq(sentBy.id, a.sentByUserId))
    .leftJoin(decidedBy, eq(decidedBy.id, a.decidedByUserId))
    .leftJoin(withdrawnBy, eq(withdrawnBy.id, a.withdrawnByUserId))
    .leftJoin(
      replaces,
      and(eq(replaces.organizationId, a.organizationId), eq(replaces.id, a.replacesApplicationId)),
    )
    .leftJoin(
      replacement,
      and(
        eq(replacement.organizationId, a.organizationId),
        eq(replacement.replacesApplicationId, a.id),
      ),
    )
    .where(and(applicationScope(ctx), eq(a.id, id)))
  if (!row) throw new Error('applicationDetailOf: the row in scope vanished')
  const app = row.app
  const [details] = await db
    .select({
      kind: d.kind,
      name: d.name,
      phone: d.phone,
      email: d.email,
      country: d.country,
      address: d.address,
      rcNumber: d.rcNumber,
      directorName: d.directorName,
      idType: d.idType,
      idIssuingCountry: d.idIssuingCountry,
      idExpiresOn: d.idExpiresOn,
      idNumberLast4: d.idNumberLast4,
      occupation: d.occupation,
      sourceOfFunds: d.sourceOfFunds,
      sourceOfFundsNote: d.sourceOfFundsNote,
      pep: d.pep,
      pepNote: d.pepNote,
      answers: d.answers,
      interestUnitId: d.interestUnitId,
      interestUnitTypeId: d.interestUnitTypeId,
      interestPlanTemplateId: d.interestPlanTemplateId,
      declarationName: d.declarationName,
      declaredAt: d.declaredAt,
      idScanFileId: d.idScanFileId,
      cacFileId: d.cacFileId,
      idNumberHash: d.idNumberHash,
    })
    .from(d)
    .where(and(eq(d.organizationId, ctx.organizationId), eq(d.applicationId, app.id)))
  const status = liveStatus(app, now)
  const interest = await interestFacts(
    db,
    ctx.organizationId,
    app.projectId,
    details
      ? {
          unitId: details.interestUnitId,
          unitTypeId: details.interestUnitTypeId,
          planTemplateId: details.interestPlanTemplateId,
        }
      : {
          unitId: app.prefillUnitId,
          unitTypeId: app.prefillUnitTypeId,
          planTemplateId: app.prefillPlanTemplateId,
        },
    { today: lagosTodayIso(now), landOn: ctx.features.has('land') },
  )
  const perms = ctx.member.permissions
  const seesKyc = hasPermission(perms, 'compliance', 'view')
  const files = details
    ? [
        ...(details.idScanFileId ? [{ kind: 'id_scan' as const }] : []),
        ...(details.cacFileId ? [{ kind: 'cac_certificate' as const }] : []),
      ]
    : []
  const open = status === 'sent'
  const waiting = status === 'submitted' && !app.erasedAt && details !== undefined
  const matches = waiting && details ? await applicationMatches(db, ctx, details, seesKyc) : []
  return {
    id: app.id,
    number: applicationRef(app.number),
    status,
    version: app.version,
    project: { id: app.projectId, name: row.projectName },
    entityId: app.entityId,
    sentAt: app.createdAt.toISOString(),
    sentByName: row.sentByName,
    expiresAt: app.expiresAt.toISOString(),
    prospect:
      app.prefillName || app.prefillPhone
        ? { name: app.prefillName, phone: app.prefillPhone }
        : null,
    submittedAt: app.submittedAt?.toISOString() ?? null,
    decision: app.decidedAt
      ? {
          at: app.decidedAt.toISOString(),
          byName: row.decidedByName ?? 'Someone',
          reason: app.declineReason,
          note: app.declineNote,
        }
      : null,
    withdrawn:
      app.withdrawnAt && app.withdrawnReason
        ? {
            at: app.withdrawnAt.toISOString(),
            byName: row.withdrawnByName,
            reason: app.withdrawnReason,
          }
        : null,
    replaces:
      app.replacesApplicationId && row.replacesNumber
        ? { id: app.replacesApplicationId, number: applicationRef(row.replacesNumber) }
        : null,
    replacedBy:
      row.replacedById && row.replacedByNumber
        ? { id: row.replacedById, number: applicationRef(row.replacedByNumber) }
        : null,
    contactId: app.contactId,
    applicant: details
      ? {
          kind: details.kind,
          name: details.name,
          phone: details.phone,
          email: details.email,
          country: details.country,
          address: details.address,
          rcNumber: details.rcNumber,
          directorName: details.directorName,
        }
      : null,
    kyc:
      details && seesKyc
        ? {
            idType: details.idType,
            idIssuingCountry: details.idIssuingCountry,
            idMasked: maskIdNumber(details.idNumberLast4),
            idExpiresOn: details.idExpiresOn,
            occupation: details.occupation,
            sourceOfFunds: details.sourceOfFunds,
            sourceOfFundsNote: details.sourceOfFundsNote,
            pep: details.pep,
            pepNote: details.pepNote,
          }
        : null,
    kycHidden: Boolean(details) && !seesKyc,
    files,
    answers: details
      ? parsed<ApplicationAnswers>(applicationAnswers, details.answers, 'answers', app.id)
      : null,
    interest: interest
      ? {
          unit: interest.unit,
          unitType: interest.unitType,
          plan: interest.plan,
          label: interest.label,
          sellable: interest.sellable,
        }
      : null,
    form: parsed<FormSnapshot>(formSnapshot, app.formSnapshot, 'form_snapshot', app.id),
    declaration: details
      ? { name: details.declarationName, declaredAt: details.declaredAt.toISOString() }
      : null,
    matches,
    refusals: app.refusedSubmits,
    erasedAt: app.erasedAt?.toISOString() ?? null,
    erasedReason: app.erasedReason,
    can: {
      accept:
        waiting &&
        hasPermission(perms, 'sales', 'create') &&
        hasPermission(perms, 'compliance', 'edit'),
      decline: waiting && hasPermission(perms, 'sales', 'edit'),
      resend:
        canSendAgain(app, status, Boolean(row.replacedById)) &&
        hasPermission(perms, 'sales', 'create'),
      withdraw: open && hasPermission(perms, 'sales', 'create'),
      scan: waiting && files.length > 0 && hasPermission(perms, 'compliance', 'edit'),
    },
  }
}
