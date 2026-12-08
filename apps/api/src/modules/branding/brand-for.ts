import { type BrandColours, brandColours, type PriceSheetContact } from '@vento/shared'
import { and, eq, isNull, or } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { brandings } from '@/db/schema'

// Which brand an output uses (plan §2): the company's own row, else the organization's, else the
// default (the organization's name as a wordmark, the deep neutral band, no contact block). One
// indexed read. Documents freeze what this returns in their snapshots (decision 0037).

export type BrandRow = typeof brandings.$inferSelect

export type ResolvedBrand = {
  source: 'company' | 'organization' | 'default'
  logoFileId: string | null
  tagline: string | null
  contact: PriceSheetContact | null
  colours: BrandColours
}

const DEFAULT: Omit<ResolvedBrand, 'colours'> = {
  source: 'default',
  logoFileId: null,
  tagline: null,
  contact: null,
}

/** The contact block, or null when it would be empty (design: never an empty panel). */
export function contactOf(row: BrandRow): PriceSheetContact | null {
  const contact = {
    phone: row.phone,
    email: row.email,
    address: row.address,
    website: row.website,
    whatsapp: row.whatsapp,
    instagram: row.instagram,
    facebook: row.facebook,
    xHandle: row.xHandle,
    tiktok: row.tiktok,
  }
  return Object.values(contact).some((v) => v !== null) ? contact : null
}

export function resolveRow(row: BrandRow | null, source: ResolvedBrand['source']): ResolvedBrand {
  if (!row) return { ...DEFAULT, colours: brandColours(null, null) }
  return {
    source,
    logoFileId: row.logoFileId,
    tagline: row.tagline,
    contact: contactOf(row),
    colours: brandColours(row.primaryColour, row.accentColour),
  }
}

/** The organization's and (when asked) the company's rows. */
export async function brandRows(
  db: DbOrTx,
  organizationId: string,
  entityId: string | null,
): Promise<{ organization: BrandRow | null; company: BrandRow | null }> {
  const rows = await db
    .select()
    .from(brandings)
    .where(
      and(
        eq(brandings.organizationId, organizationId),
        entityId === null
          ? isNull(brandings.entityId)
          : or(isNull(brandings.entityId), eq(brandings.entityId, entityId)),
      ),
    )
  return {
    organization: rows.find((r) => r.entityId === null) ?? null,
    company: rows.find((r) => r.entityId !== null) ?? null,
  }
}

/** The brand for an output of `entityId` (a project's company, a subscription's). */
export async function brandFor(
  db: DbOrTx,
  organizationId: string,
  entityId: string | null,
): Promise<ResolvedBrand> {
  const { organization, company } = await brandRows(db, organizationId, entityId)
  if (company) return resolveRow(company, 'company')
  return resolveRow(organization, organization ? 'organization' : 'default')
}
