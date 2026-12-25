import { and, eq, inArray } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { buyerKyc, contacts, reservations, subscriptions } from '@/db/schema'

// The names `cleanReason` removes from a sale's or unit's free-text reasons (Ask brick 2, plan
// "Settled at plan time" 5): the buyer and, for a company buyer, the KYC director. Joint buyers
// don't exist in the data model. Read only to remove them: these names never leave Ask's part.
// The caller found the record in the person's scope first; every read here is this
// organization's.

type NamesCtx = Pick<ServiceContext, 'db' | 'organizationId'>

/** Each name once, blanks left out. */
function namesOf(rows: readonly { name: string | null; director: string | null }[]): string[] {
  const out = new Set<string>()
  for (const r of rows) {
    for (const n of [r.name, r.director]) if (n?.trim()) out.add(n.trim())
  }
  return [...out]
}

async function buyerNames(ctx: NamesCtx, contactIds: readonly string[]): Promise<string[]> {
  if (contactIds.length === 0) return []
  const rows = await ctx.db
    .select({ name: contacts.name, director: buyerKyc.directorName })
    .from(contacts)
    .leftJoin(
      buyerKyc,
      and(
        eq(buyerKyc.organizationId, contacts.organizationId),
        eq(buyerKyc.contactId, contacts.id),
      ),
    )
    .where(
      and(eq(contacts.organizationId, ctx.organizationId), inArray(contacts.id, [...contactIds])),
    )
  return namesOf(rows)
}

/** The sale's buyer and their KYC director. */
export async function saleContactNames(ctx: NamesCtx, subscriptionId: string): Promise<string[]> {
  const [sale] = await ctx.db
    .select({ contactId: subscriptions.contactId })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        eq(subscriptions.id, subscriptionId),
      ),
    )
  return sale ? buyerNames(ctx, [sale.contactId]) : []
}

/** Everyone who bought or reserved the unit, with their KYC directors. */
export async function unitContactNames(ctx: NamesCtx, unitId: string): Promise<string[]> {
  const ids = await ctx.db
    .selectDistinct({ contactId: subscriptions.contactId })
    .from(subscriptions)
    .where(
      and(eq(subscriptions.organizationId, ctx.organizationId), eq(subscriptions.unitId, unitId)),
    )
    .union(
      ctx.db
        .selectDistinct({ contactId: reservations.contactId })
        .from(reservations)
        .where(
          and(eq(reservations.organizationId, ctx.organizationId), eq(reservations.unitId, unitId)),
        ),
    )
  return buyerNames(
    ctx,
    ids.map((r) => r.contactId),
  )
}
