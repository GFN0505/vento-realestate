import { and, eq, notInArray } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { runQueries } from '@/db/run-queries'
import {
  encumbrances,
  parcels,
  titleDocuments,
  titleDocumentVersions,
  titleStages,
} from '@/db/schema'

// The names `cleanReason` removes from a parcel's free-text reasons (Ask brick 2, plan "Settled
// at plan time" 5): the seller, every encumbrance's claimant and lawyer, who issued each title
// stage and title document version, and the families a receipt or agreement is named after
// ("Adeyemi family"; an `other` document's name is its label, "Query letter"). Read only to remove them: these names never leave
// Ask's part, whatever the viewer may see on the page. The caller found the parcel in the
// person's scope first; every read here is this organization's.

type NamesCtx = Pick<ServiceContext, 'db' | 'organizationId'>

/** Each name once, trimmed, blanks left out. */
export function distinctNames(values: readonly (string | null)[]): string[] {
  const out = new Set<string>()
  for (const v of values) if (v?.trim()) out.add(v.trim())
  return [...out]
}

/** The parcel's seller, claimants, lawyers and issuers. */
export async function parcelContactNames(ctx: NamesCtx, parcelId: string): Promise<string[]> {
  const org = ctx.organizationId
  const [sellers, claims, stages, versions, documents] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({ name: parcels.seller })
        .from(parcels)
        .where(and(eq(parcels.organizationId, org), eq(parcels.id, parcelId))),
    () =>
      ctx.db
        .select({ claimant: encumbrances.claimant, lawyer: encumbrances.lawyer })
        .from(encumbrances)
        .where(and(eq(encumbrances.organizationId, org), eq(encumbrances.parcelId, parcelId))),
    () =>
      ctx.db
        .select({ name: titleStages.issuedBy })
        .from(titleStages)
        .where(and(eq(titleStages.organizationId, org), eq(titleStages.parcelId, parcelId))),
    () =>
      ctx.db
        .select({ name: titleDocumentVersions.issuedBy })
        .from(titleDocumentVersions)
        .innerJoin(
          titleDocuments,
          and(
            eq(titleDocuments.organizationId, titleDocumentVersions.organizationId),
            eq(titleDocuments.id, titleDocumentVersions.documentId),
          ),
        )
        .where(
          and(eq(titleDocumentVersions.organizationId, org), eq(titleDocuments.parcelId, parcelId)),
        ),
    () =>
      ctx.db
        .select({ name: titleDocuments.name })
        .from(titleDocuments)
        .where(
          and(
            eq(titleDocuments.organizationId, org),
            eq(titleDocuments.parcelId, parcelId),
            notInArray(titleDocuments.type, ['other', 'encumbrance_evidence']),
          ),
        ),
  ])
  return distinctNames([
    ...sellers.map((r) => r.name),
    ...claims.flatMap((r) => [r.claimant, r.lawyer]),
    ...stages.map((r) => r.name),
    ...versions.map((r) => r.name),
    ...documents.map((r) => r.name),
  ])
}

/**
 * A place name as whole phrases for `cleanReason`: the name and each comma-separated part ("Plot
 * 22, Folu Ayo" → itself, "Plot 22", "Folu Ayo"). Never split into words: "plot" alone stays.
 */
export function placePhrases(names: readonly string[]): string[] {
  return distinctNames(names.flatMap((n) => [n, ...n.split(',')]))
}

/**
 * The parcel's name and its parts, removed whole from its reasons (a parcel's name can carry a
 * landowner's: "Plot 9, Mama Nkechi"). Read only to remove them.
 */
export async function parcelContactPhrases(ctx: NamesCtx, parcelId: string): Promise<string[]> {
  const rows = await ctx.db
    .select({ name: parcels.name })
    .from(parcels)
    .where(and(eq(parcels.organizationId, ctx.organizationId), eq(parcels.id, parcelId)))
  return placePhrases(rows.map((r) => r.name))
}
