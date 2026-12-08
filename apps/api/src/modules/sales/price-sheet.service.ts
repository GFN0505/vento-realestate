import {
  type CombinedSheetView,
  type combinedSheetInput,
  hasPermission,
  PRICE_SHEET_WORDS,
  type PriceSheetView,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { entities, projects } from '@/db/schema'
import { loadLogo } from '@/documents/pdf/brand'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { loadProject, projectScope, projectTarget } from '@/modules/projects/project-access'
import { latestLink } from './price-sheet-links'
import { loadCombinedSheet, loadPriceSheet, staffReader } from './price-sheet-model'
import { combinedPdf, dataUriLogo, sheetFilename, sheetHtml, sheetPdf } from './price-sheet-render'
import { salesMetadata } from './sales-access'

// The staff side of the price sheet (plan §5): the panel's summary, the preview, the PDFs. Every
// read goes through projectScope (a project outside it is NOT_FOUND); every PDF made is audited.
// The PDFs are drawn now and not stored: a sheet is only true at its "as at".

const PDF = 'application/pdf'
/** As many projects as `combinedSheetInput` lets a person choose. */
const MAX_COMBINED = 50

async function factsFor(ctx: ServiceContext, projectId: string, now: Date) {
  const p = await loadProject(ctx.db, ctx, projectId)
  const facts = await loadPriceSheet(ctx.db, ctx.organizationId, p.id, now, staffReader(ctx))
  if (!facts) throw notFound()
  return { p, facts }
}

/** The panel: state, counts, the list it reads, what was left out and why, the link. */
export async function getPriceSheet(
  ctx: ServiceContext,
  projectId: string,
): Promise<PriceSheetView> {
  const now = new Date()
  const { p, facts } = await factsFor(ctx, projectId, now)
  const canEdit = hasPermission(ctx.member.permissions, 'sales', 'edit')
  return {
    project: { id: p.id, name: p.name },
    state: facts.model.state,
    available: facts.model.card.available,
    total: facts.total,
    asAt: now.toISOString(),
    list: facts.list ? { name: facts.list.name, since: facts.list.since } : null,
    leftOut: facts.leftOut,
    link: await latestLink(ctx.db, ctx.organizationId, p.id, { withUrl: canEdit }),
    can: {
      share: canEdit && !facts.archived,
      manageLink: canEdit,
      editBranding:
        hasPermission(ctx.member.permissions, 'settings', 'edit') && ctx.member.projectIds === null,
    },
  }
}

/** The sheet as the public page draws it, for the preview's sandboxed iframe. */
export async function priceSheetPreview(
  ctx: ServiceContext,
  projectId: string,
): Promise<{ html: string }> {
  const { facts } = await factsFor(ctx, projectId, new Date())
  const logo = await loadLogo(ctx.db, ctx.storage, ctx.organizationId, facts.brand.logoFileId)
  // The iframe is sandboxed and has no scripts; a nonce is still required by the page's CSP shape.
  return {
    html: sheetHtml(facts.model, facts.brand, {
      nonce: 'preview',
      logo: dataUriLogo(logo),
      pdfHref: null,
    }),
  }
}

/** The PDF, drawn now. CONFLICT `no_current_list`, `none_available`, `pdf_failed`. */
export async function priceSheetPdf(ctx: ServiceContext, projectId: string): Promise<File> {
  const now = new Date()
  const { p, facts } = await factsFor(ctx, projectId, now)
  if (facts.model.state === 'no_list') {
    throw conflict('no_current_list', PRICE_SHEET_WORDS.noListStaff(p.name))
  }
  if (facts.model.state === 'none_available') {
    throw conflict('none_available', PRICE_SHEET_WORDS.noneAvailableStaff)
  }
  const logo = await loadLogo(ctx.db, ctx.storage, ctx.organizationId, facts.brand.logoFileId)
  const bytes = await sheetPdf(ctx.organizationId, facts.model, facts.brand, logo)
  await recordAudit(ctx.db, {
    organizationId: ctx.organizationId,
    action: 'sales.price_sheet.issued',
    actor: actorOf(ctx),
    target: projectTarget(p),
    metadata: { ...salesMetadata(p), units: facts.model.card.available, combined: false },
  })
  return new File([bytes], sheetFilename(`${p.name} price sheet`, now.toISOString()), { type: PDF })
}

type CombinedInput = z.output<typeof combinedSheetInput>

/** The company (in the member's reach) and its chosen live projects in scope; NOT_FOUND otherwise. */
async function combinedScope(ctx: ServiceContext, input: CombinedInput) {
  const visible = ctx.member.entityIds === null || ctx.member.entityIds.includes(input.entityId)
  const [company] = visible
    ? await ctx.db
        .select({ id: entities.id, name: entities.name, rcNumber: entities.rcNumber })
        .from(entities)
        .where(
          and(
            eq(entities.organizationId, ctx.organizationId),
            eq(entities.id, input.entityId),
            sql`${entities.status} <> 'archived'`,
          ),
        )
    : []
  if (!company) throw notFound()
  const chosen = input.projectIds === 'all' ? null : [...new Set(input.projectIds)]
  const rows = await ctx.db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(
      and(
        projectScope(ctx),
        eq(projects.entityId, company.id),
        isNull(projects.archivedAt),
        chosen ? inArray(projects.id, chosen) : undefined,
      ),
    )
    .orderBy(asc(projects.name))
  // "All" is a company's live projects in scope; past 50, the sheet is too long to be useful and
  // too heavy to draw under the shared render cap.
  if (!chosen && rows.length > MAX_COMBINED) {
    throw badRequest(
      'too_many_projects',
      `${company.name} has ${rows.length} projects. Choose up to ${MAX_COMBINED} for one sheet.`,
    )
  }
  // A chosen project that isn't there (another company's, out of scope, archived) is NOT_FOUND,
  // whatever the reason, so the answer says nothing about it.
  if (chosen && rows.length !== chosen.length)
    throw notFound("We couldn't find one of those projects.")
  return { company, projects: rows }
}

/** The combined sheet's panel: which projects are on it and which are left out. */
export async function getCombinedSheet(
  ctx: ServiceContext,
  input: CombinedInput,
): Promise<CombinedSheetView> {
  const now = new Date()
  const { company, projects: chosen } = await combinedScope(ctx, input)
  const facts = await loadCombinedSheet(
    ctx.db,
    ctx.organizationId,
    { ...company, organizationName: ctx.organizationName },
    chosen,
    now,
    staffReader(ctx),
  )
  return {
    company: { id: company.id, name: company.name },
    asAt: now.toISOString(),
    projects: facts.included,
    leftOut: facts.leftOut,
  }
}

/**
 * The combined PDF. One project left is the single-project sheet (design §7.1). CONFLICT
 * `no_current_list` when no chosen project has a current list; `pdf_failed`.
 */
export async function combinedSheetPdf(ctx: ServiceContext, input: CombinedInput): Promise<File> {
  const now = new Date()
  const { company, projects: chosen } = await combinedScope(ctx, input)
  const facts = await loadCombinedSheet(
    ctx.db,
    ctx.organizationId,
    { ...company, organizationName: ctx.organizationName },
    chosen,
    now,
    staffReader(ctx),
  )
  const [only, ...more] = facts.included
  if (!only) {
    throw conflict('no_current_list', 'None of these projects has a current price list yet.')
  }
  if (more.length === 0) return priceSheetPdf(ctx, only.id)
  const logo = await loadLogo(ctx.db, ctx.storage, ctx.organizationId, facts.brand.logoFileId)
  const bytes = await combinedPdf(ctx.organizationId, facts.model, facts.brand, logo)
  await recordAudit(ctx.db, {
    organizationId: ctx.organizationId,
    action: 'sales.price_sheet.issued',
    actor: actorOf(ctx),
    target: { type: 'entity', id: company.id, label: company.name },
    metadata: {
      entityId: company.id,
      projectIds: facts.included.map((p) => p.id),
      units: facts.included.reduce((n, p) => n + p.available, 0),
      combined: true,
    },
  })
  return new File([bytes], sheetFilename(`${company.name} price sheet`, now.toISOString()), {
    type: PDF,
  })
}
