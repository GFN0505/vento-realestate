import { OPEN_SUBSCRIPTION_STATUSES, subscriptionRef, type UnitDetail } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { contacts, reservations, subscriptions } from '@/db/schema'
import { reservationView } from './reservations.service'
import { subscriptionScope } from './subscription-access'

// What the unit sheet needs from slice 3 (plan §8 *Reserve sheet*): the unit's active hold with
// what this member may do to it (Extend, Release), and its open subscription for **Open
// subscription**. Two indexed reads by unit (the partial uniques on active holds and open sales).

type Ctx = Pick<ServiceContext, 'organizationId' | 'member' | 'user'>

export async function unitSaleState(
  db: DbOrTx,
  ctx: Ctx,
  unitId: string,
  now: Date = new Date(),
): Promise<Pick<UnitDetail, 'hold' | 'sale'>> {
  const [[hold], [sale]] = await runQueries(db, [
    () =>
      db
        .select({ id: reservations.id })
        .from(reservations)
        .where(
          and(
            eq(reservations.organizationId, ctx.organizationId),
            eq(reservations.unitId, unitId),
            eq(reservations.status, 'active'),
          ),
        ),
    () =>
      db
        .select({
          id: subscriptions.id,
          number: subscriptions.number,
          status: subscriptions.status,
          buyerName: contacts.name,
        })
        .from(subscriptions)
        .innerJoin(
          contacts,
          and(
            eq(contacts.organizationId, subscriptions.organizationId),
            eq(contacts.id, subscriptions.contactId),
          ),
        )
        .where(
          and(
            subscriptionScope(ctx),
            eq(subscriptions.unitId, unitId),
            inArray(subscriptions.status, [...OPEN_SUBSCRIPTION_STATUSES]),
          ),
        ),
  ])
  return {
    hold: hold ? await reservationView(db, ctx, hold.id, now) : null,
    sale: sale ? { ...sale, number: subscriptionRef(sale.number) } : null,
  }
}
