import { createHash } from 'node:crypto'
import { saveBrandingInput, saveCompanyBrandingInput } from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { loadMembership, type ServiceContext } from '@/access/context'
import { env } from '@/env'
import { assertLocalOnly } from '@/lib/local-only'
import { saveBranding, saveCompanyBranding } from '@/modules/branding/branding.service'
import { createLink } from '@/modules/sales/price-sheet-links'
import { availabilityForOrganization } from '@/platform/snapshot'
import { incomingKey, type Storage } from '@/storage'
import type { DbOrTx } from './client'
import { sampleLogoPng } from './sample-files'
import { brandings, entities, files, priceSheetLinks, projects } from './schema'
import { ORGANIZATION_BRAND, PARKVIEW, PARKVIEW_BRAND, SHARED_PROJECT } from './seed-branding-data'

// The golden thread's branding and its shared price sheet (Sales plan §10), through the real
// services: Olumide sets the organization's brand and Parkview's own, Grace shares Victoria
// Gardens Phase 2's prices. Run after seed-sales.ts (the link needs a current list). Idempotent:
// a brand already saved and a live link are left alone.

type Person = { id: string; name: string; email: string }

export type BrandingSeedInput = {
  organizationId: string
  owner: Person
  grace: Person
  storage: Storage
}

async function contextOf(
  tx: DbOrTx,
  input: BrandingSeedInput,
  person: Person,
): Promise<ServiceContext> {
  const membership = await loadMembership(tx, person.id, input.organizationId)
  if (membership?.organizationId !== input.organizationId) {
    throw new Error(`${person.name} is not a member of the seed organization`)
  }
  return {
    db: tx,
    organizationId: input.organizationId,
    organizationName: membership.organizationName,
    user: person,
    member: membership.member,
    sessionId: null,
    features: await availabilityForOrganization(tx, input.organizationId),
    storage: input.storage,
  }
}

/** A finished `brand_logo` upload by `ctx.user`, as `files.completeUpload` leaves one. */
async function uploadLogo(ctx: ServiceContext, rgb: [number, number, number]): Promise<string> {
  const bytes = sampleLogoPng(rgb)
  const [row] = (await ctx.db.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
  if (!row) throw new Error('uuidv7() returned nothing')
  const key = incomingKey(ctx.organizationId, row.id)
  await ctx.storage.putObject(key, bytes, 'image/png')
  await ctx.db.insert(files).values({
    id: row.id,
    organizationId: ctx.organizationId,
    purpose: 'brand_logo',
    status: 'ready',
    objectKey: key,
    originalName: 'logo.png',
    declaredType: 'image/png',
    contentType: 'image/png',
    sizeBytes: bytes.length,
    imageWidth: 480,
    imageHeight: 160,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    uploadedByUserId: ctx.user.id,
    completedAt: new Date(),
  })
  return row.id
}

export type BrandingSeedResult = { brands: number; linkUrl: string | null }

export async function seedBranding(
  db: DbOrTx,
  input: BrandingSeedInput,
): Promise<BrandingSeedResult> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const owner = await contextOf(db, input, input.owner)
  let brands = 0

  const [orgBrand] = await db
    .select({ id: brandings.id })
    .from(brandings)
    .where(and(eq(brandings.organizationId, input.organizationId), isNull(brandings.entityId)))
  if (!orgBrand) {
    const { logoRgb, ...fields } = ORGANIZATION_BRAND
    const logoFileId = await uploadLogo(owner, logoRgb)
    await saveBranding(
      owner,
      saveBrandingInput.parse({ ...fields, expectedVersion: 0, logoFileId }),
    )
    brands += 1
  }

  const [parkview] = await db
    .select({ id: entities.id, own: brandings.id })
    .from(entities)
    .leftJoin(
      brandings,
      and(
        eq(brandings.organizationId, entities.organizationId),
        eq(brandings.entityId, entities.id),
      ),
    )
    .where(and(eq(entities.organizationId, input.organizationId), eq(entities.name, PARKVIEW)))
  if (parkview && !parkview.own) {
    const { logoRgb, ...fields } = PARKVIEW_BRAND
    const logoFileId = await uploadLogo(owner, logoRgb)
    await saveCompanyBranding(
      owner,
      saveCompanyBrandingInput.parse({
        ...fields,
        entityId: parkview.id,
        mode: 'own',
        expectedVersion: 0,
        logoFileId,
      }),
    )
    brands += 1
  }

  const [shared] = await db
    .select({ id: projects.id, live: priceSheetLinks.id })
    .from(projects)
    .leftJoin(
      priceSheetLinks,
      and(
        eq(priceSheetLinks.organizationId, projects.organizationId),
        eq(priceSheetLinks.projectId, projects.id),
        isNull(priceSheetLinks.turnedOffAt),
      ),
    )
    .where(
      and(eq(projects.organizationId, input.organizationId), eq(projects.name, SHARED_PROJECT)),
    )
  let linkUrl: string | null = null
  if (shared && !shared.live) {
    const grace = await contextOf(db, input, input.grace)
    linkUrl = (await createLink(grace, shared.id)).link.url
  }
  return { brands, linkUrl }
}
