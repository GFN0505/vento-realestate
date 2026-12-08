import {
  type BrandingView,
  brandColours,
  type getBrandingInput,
  hasPermission,
  type saveBrandingInput,
  type saveCompanyBrandingInput,
} from '@vento/shared'
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { auditEvents, brandings, entities } from '@/db/schema'
import { conflict, forbidden, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'
import { attachFile, keepUpload, signDownload } from '@/modules/files/files.records'
import { type BrandRow, brandRows, resolveRow } from './brand-for'

// Company branding (plan §2 and §5–§6): the organization's row and, for a company that wants its
// own, the company's. Settings edit with every company changes the organization's (the router);
// a company's own needs Settings edit and access to that company with no project limit (here).
// Every write locks the row it changes and checks `expectedVersion`, so two people saving at
// once can't silently overwrite each other. A new logo is copied to `kept/` before the
// transaction opens and attached inside it (decision 0025's two-step).

type SaveInput = z.output<typeof saveBrandingInput>
type SaveCompanyInput = z.output<typeof saveCompanyBrandingInput>
type Fields = Omit<SaveInput, 'expectedVersion'>

const TARGET = 'branding'

/** The values a person sets, as the row stores them. */
function columnsOf(f: Fields) {
  return {
    logoFileId: f.logoFileId,
    primaryColour: f.primary,
    accentColour: f.accent,
    phone: f.phone,
    email: f.email,
    address: f.address,
    website: f.website,
    tagline: f.tagline,
    whatsapp: f.whatsapp,
    instagram: f.instagram,
    facebook: f.facebook,
    xHandle: f.xHandle,
    tiktok: f.tiktok,
  }
}

type Columns = ReturnType<typeof columnsOf>
const COLUMN_KEYS = [
  'logoFileId',
  'primaryColour',
  'accentColour',
  'phone',
  'email',
  'address',
  'website',
  'tagline',
  'whatsapp',
  'instagram',
  'facebook',
  'xHandle',
  'tiktok',
] as const satisfies readonly (keyof Columns)[]

/** Audit words: the fields that changed, the logo as a marker (its id says nothing). */
function auditDiff(before: Columns | null, after: Columns) {
  const changed = COLUMN_KEYS.filter((k) => (before?.[k] ?? null) !== after[k])
  const word = (k: (typeof COLUMN_KEYS)[number], side: Columns | null) => {
    if (k !== 'logoFileId') return side?.[k] ?? null
    if (side === null) return null
    return side.logoFileId === null ? 'None' : 'Logo'
  }
  const name = (k: (typeof COLUMN_KEYS)[number]) => (k === 'logoFileId' ? 'logo' : k)
  return {
    changed,
    before: Object.fromEntries(changed.map((k) => [name(k), word(k, before)])),
    after: Object.fromEntries(
      changed.map((k) => [
        name(k),
        k === 'logoFileId'
          ? logoMarker(before?.logoFileId ?? null, after.logoFileId)
          : word(k, after),
      ]),
    ),
  }
}

function logoMarker(before: string | null, after: string | null): string {
  if (after === null) return 'Removed'
  return before === null ? 'Added' : 'Changed'
}

function rowColumns(row: BrandRow): Columns {
  return {
    logoFileId: row.logoFileId,
    primaryColour: row.primaryColour,
    accentColour: row.accentColour,
    phone: row.phone,
    email: row.email,
    address: row.address,
    website: row.website,
    tagline: row.tagline,
    whatsapp: row.whatsapp,
    instagram: row.instagram,
    facebook: row.facebook,
    xHandle: row.xHandle,
    tiktok: row.tiktok,
  }
}

function brandOut(row: BrandRow | null) {
  if (!row) return null
  return {
    logoFileId: row.logoFileId,
    primary: row.primaryColour,
    accent: row.accentColour,
    phone: row.phone,
    email: row.email,
    address: row.address,
    website: row.website,
    tagline: row.tagline,
    whatsapp: row.whatsapp,
    instagram: row.instagram,
    facebook: row.facebook,
    xHandle: row.xHandle,
    tiktok: row.tiktok,
    version: row.version,
  }
}

type Access = Pick<ServiceContext, 'member'>

/** Settings edit with every company and project: the organization's brand. */
function canEditOrganization(ctx: Access): boolean {
  return (
    hasPermission(ctx.member.permissions, 'settings', 'edit') &&
    ctx.member.entityIds === null &&
    ctx.member.projectIds === null
  )
}

function seesCompany(ctx: Access, entityId: string): boolean {
  return ctx.member.entityIds === null || ctx.member.entityIds.includes(entityId)
}

/** Settings edit, the company in reach, and no project limit (a project isn't a company). */
function canEditCompany(ctx: Access, entityId: string): boolean {
  return (
    hasPermission(ctx.member.permissions, 'settings', 'edit') &&
    seesCompany(ctx, entityId) &&
    ctx.member.projectIds === null
  )
}

/** The company, when the member may see it; NOT_FOUND otherwise, whatever the id. */
async function companyOf(db: DbOrTx, ctx: ServiceContext & Access, entityId: string) {
  if (!seesCompany(ctx, entityId)) throw notFound()
  const [row] = await db
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .where(and(eq(entities.organizationId, ctx.organizationId), eq(entities.id, entityId)))
  if (!row) throw notFound()
  return row
}

async function lastChangedBy(db: DbOrTx, organizationId: string, id: string): Promise<string> {
  const [row] = await db
    .select({
      actorUserId: auditEvents.actorUserId,
      actorName: auditEvents.actorName,
      actorStanding: ACTOR_STANDING,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, organizationId),
        eq(auditEvents.targetType, TARGET),
        eq(auditEvents.targetId, id),
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(1)
  return row ? actorFor(row).name : 'Someone'
}

async function stale(db: DbOrTx, organizationId: string, rowId: string | null) {
  const name = rowId ? await lastChangedBy(db, organizationId, rowId) : 'Someone'
  return conflict(
    'stale',
    `${name} changed the branding a moment ago. Check the latest, then save again.`,
    { changedByName: name },
  )
}

/** The brand for the form: the saved rows, what applies, a short link to the logo. */
export async function getBranding(
  ctx: ServiceContext,
  input: z.output<typeof getBrandingInput>,
): Promise<BrandingView> {
  const company = input.entityId ? await companyOf(ctx.db, ctx, input.entityId) : null
  const rows = await brandRows(ctx.db, ctx.organizationId, company?.id ?? null)
  const resolved = rows.company
    ? resolveRow(rows.company, 'company')
    : resolveRow(rows.organization, rows.organization ? 'organization' : 'default')
  const logoUrl = resolved.logoFileId
    ? await signDownload(ctx, resolved.logoFileId, {
        purpose: 'brand_logo',
        disposition: 'inline',
        filename: 'logo',
      })
        .then((link) => link.url)
        // A logo that no longer reads shows the wordmark, as every output does.
        .catch(() => null)
    : null
  const c = resolved.colours
  return {
    organization: brandOut(rows.organization),
    company: company
      ? {
          entityId: company.id,
          name: company.name,
          mode: rows.company ? 'own' : 'same',
          brand: brandOut(rows.company),
        }
      : null,
    resolved: {
      primary: c.primary,
      onPrimary: c.onPrimary,
      accent: c.accent,
      primaryDeepened: c.primaryDeepened,
      accentDeepened: c.accentDeepened,
    },
    logoUrl,
    can: {
      edit: canEditOrganization(ctx),
      editCompany: company ? canEditCompany(ctx, company.id) : false,
    },
  }
}

/** The row for `entityId` (null: the organization's), locked. */
async function lockRow(tx: DbOrTx, organizationId: string, entityId: string | null) {
  const [row] = await tx
    .select()
    .from(brandings)
    .where(
      and(
        eq(brandings.organizationId, organizationId),
        entityId === null ? isNull(brandings.entityId) : eq(brandings.entityId, entityId),
      ),
    )
    .for('update')
  return row ?? null
}

type Target = { entityId: string | null; label: string }

/**
 * Writes the brand for the organization (entityId null) or a company: insert the first time,
 * update after, nothing at all when nothing changed. Returns whether a row changed.
 */
async function writeBrand(
  ctx: ServiceContext,
  target: Target,
  input: SaveInput,
  onWritten: (tx: DbOrTx, row: BrandRow, created: boolean) => Promise<void>,
): Promise<void> {
  const fields = columnsOf(input)
  // A different logo than the saved one is a fresh upload: copy it before the transaction.
  const saved = (await brandRows(ctx.db, ctx.organizationId, target.entityId))[
    target.entityId === null ? 'organization' : 'company'
  ]
  const newLogo = fields.logoFileId !== null && fields.logoFileId !== saved?.logoFileId
  if (newLogo && fields.logoFileId) await keepUpload(ctx, fields.logoFileId, 'brand_logo')

  await ctx.db.transaction(async (tx) => {
    const current = await lockRow(tx, ctx.organizationId, target.entityId)
    if ((current?.version ?? 0) !== input.expectedVersion) {
      throw await stale(tx, ctx.organizationId, current?.id ?? null)
    }
    const diff = auditDiff(current ? rowColumns(current) : null, fields)
    if (current && diff.changed.length === 0) return
    if (fields.logoFileId !== null && fields.logoFileId !== current?.logoFileId) {
      await attachFile(tx, ctx, fields.logoFileId, 'brand_logo', { kept: true })
    }
    const row = current
      ? (
          await tx
            .update(brandings)
            .set({
              ...fields,
              updatedByUserId: ctx.user.id,
              version: sql`${brandings.version} + 1`,
            })
            .where(
              and(eq(brandings.organizationId, ctx.organizationId), eq(brandings.id, current.id)),
            )
            .returning()
        )[0]
      : (
          await tx
            .insert(brandings)
            .values({
              organizationId: ctx.organizationId,
              entityId: target.entityId,
              ...fields,
              updatedByUserId: ctx.user.id,
            })
            // Someone else's first save won the race: theirs stands, this one is stale.
            .onConflictDoNothing()
            .returning()
        )[0]
    if (!row) throw await stale(tx, ctx.organizationId, null)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'platform.branding.updated',
      actor: actorOf(ctx),
      target: { type: TARGET, id: row.id, label: target.label },
      before: current ? diff.before : null,
      after: diff.after,
    })
    await onWritten(tx, row, current === null)
  })
}

/** The organization's brand. The router has checked Settings edit and every company. */
export async function saveBranding(ctx: ServiceContext, input: SaveInput): Promise<BrandingView> {
  await writeBrand(ctx, { entityId: null, label: ctx.organizationName }, input, async () => {})
  return getBranding(ctx, {})
}

function assertCanEditCompany(ctx: ServiceContext, entityId: string) {
  if (ctx.member.projectIds !== null) {
    throw forbidden(
      'all_entities_required',
      'People limited to projects can’t change a company’s branding. Ask an admin.',
    )
  }
  if (!seesCompany(ctx, entityId)) throw notFound()
}

/**
 * A company's own brand (`own`), or back to the organization's (`same`: its row is removed, so
 * outputs fall back). The router has checked Settings edit.
 */
export async function saveCompanyBranding(
  ctx: ServiceContext,
  input: SaveCompanyInput,
): Promise<BrandingView> {
  assertCanEditCompany(ctx, input.entityId)
  const company = await companyOf(ctx.db, ctx, input.entityId)
  if (input.mode === 'own') {
    const { entityId: _entityId, mode: _mode, ...rest } = input
    await writeBrand(
      ctx,
      { entityId: company.id, label: company.name },
      rest,
      (tx, row, created) =>
        created
          ? recordAudit(tx, {
              organizationId: ctx.organizationId,
              action: 'platform.branding.company_override_set',
              actor: actorOf(ctx),
              target: { type: TARGET, id: row.id, label: company.name },
              metadata: { mode: 'own', entityId: company.id },
            })
          : Promise.resolve(),
    )
  } else {
    await ctx.db.transaction(async (tx) => {
      const current = await lockRow(tx, ctx.organizationId, company.id)
      if (!current) return
      await tx
        .delete(brandings)
        .where(and(eq(brandings.organizationId, ctx.organizationId), eq(brandings.id, current.id)))
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'platform.branding.company_override_set',
        actor: actorOf(ctx),
        target: { type: TARGET, id: current.id, label: company.name },
        before: { mode: 'own' },
        after: { mode: 'same' },
        metadata: { mode: 'same', entityId: company.id },
      })
    })
  }
  return getBranding(ctx, { entityId: company.id })
}

/** For the preview: the colours a draft would draw with. */
export function draftColours(primary: string, accent: string | null) {
  return brandColours(primary, accent)
}
