import { type AnyColumn, and, eq, isNull } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { runQueries } from '@/db/run-queries'
import {
  contacts,
  goodsReceipts,
  parcels,
  projectParcels,
  purchaseOrders,
  vendorProfiles,
} from '@/db/schema'
import { distinctNames, placePhrases } from '@/modules/land/parcel-contact-names'

// The names `cleanReason` removes from a project's free-text reasons (Ask brick 2, plan "Settled
// at plan time" 5): the vendors of its purchase orders and goods received (material requests
// carry no vendor of their own; a request's vendor is its PO's), each PO's site contact, who
// signed for each delivery, and every live individual vendor in the organization (a reason can
// name a person the project never ordered from). Read only to remove them: these names never
// leave Ask's part. The caller found the project in the person's scope first; every read here
// is this organization's.

type NamesCtx = Pick<ServiceContext, 'db' | 'organizationId'>

/** The project's vendors, site contacts and delivery signers, and the people who are vendors. */
export async function projectContactNames(ctx: NamesCtx, projectId: string): Promise<string[]> {
  const org = ctx.organizationId
  const vendorOf = (vendorId: AnyColumn) =>
    and(eq(contacts.organizationId, org), eq(contacts.id, vendorId))
  const [orders, deliveries, people] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({ vendor: contacts.name, other: purchaseOrders.siteContactName })
        .from(purchaseOrders)
        .innerJoin(contacts, vendorOf(purchaseOrders.vendorId))
        .where(
          and(eq(purchaseOrders.organizationId, org), eq(purchaseOrders.projectId, projectId)),
        ),
    () =>
      ctx.db
        .select({ vendor: contacts.name, other: goodsReceipts.signedForBy })
        .from(goodsReceipts)
        .innerJoin(contacts, vendorOf(goodsReceipts.vendorId))
        .where(and(eq(goodsReceipts.organizationId, org), eq(goodsReceipts.projectId, projectId))),
    // On vendor_profiles_live_idx: the organization's live vendors, people only.
    () =>
      ctx.db
        .select({ vendor: contacts.name, other: contacts.name })
        .from(vendorProfiles)
        .innerJoin(contacts, vendorOf(vendorProfiles.contactId))
        .where(
          and(
            eq(vendorProfiles.organizationId, org),
            isNull(vendorProfiles.archivedAt),
            isNull(contacts.archivedAt),
            eq(contacts.kind, 'individual'),
          ),
        ),
  ])
  return distinctNames([...orders, ...deliveries, ...people].flatMap((r) => [r.vendor, r.other]))
}

/**
 * The project's linked parcels' names and their parts, removed whole from its reasons (Ask never
 * names a parcel). Read only to remove them, whatever the viewer may see of those parcels.
 */
export async function projectContactPhrases(ctx: NamesCtx, projectId: string): Promise<string[]> {
  const rows = await ctx.db
    .select({ name: parcels.name })
    .from(projectParcels)
    .innerJoin(
      parcels,
      and(
        eq(parcels.organizationId, projectParcels.organizationId),
        eq(parcels.id, projectParcels.parcelId),
      ),
    )
    .where(
      and(
        eq(projectParcels.organizationId, ctx.organizationId),
        eq(projectParcels.projectId, projectId),
      ),
    )
  return placePhrases(rows.map((r) => r.name))
}
