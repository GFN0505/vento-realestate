import { and, desc, eq, inArray } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { auditEvents } from '@/db/schema'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'

// Who last changed a contact (Sales slice 2 plan §2 *Shared fields*). Vendor and buyer sheets
// both go stale when the other changes the shared details, so "who" reads both modules' events
// for the contact id. Only events that bump a version count, so a certificate link or a KYC save
// in between is never named as the editor.

const VERSION_EVENTS = [
  'projects.vendor.created',
  'projects.vendor.updated',
  'projects.vendor.archived',
  'projects.vendor.restored',
  'sales.buyer.created',
  'sales.buyer.updated',
  'sales.buyer.archived',
  'sales.buyer.restored',
  // A KYC save can change the contact's address (and so its version).
  'sales.kyc.saved',
] as const

/** Who last changed the contact, from its audit trail ("Someone" when it doesn't say). */
export async function contactChangedBy(
  db: DbOrTx,
  organizationId: string,
  id: string,
): Promise<string> {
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
        inArray(auditEvents.targetType, ['vendor', 'buyer']),
        eq(auditEvents.targetId, id),
        inArray(auditEvents.action, [...VERSION_EVENTS]),
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(1)
  return row ? actorFor(row).name : 'Someone'
}
