import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { AuditActor } from '@/modules/audit/audit.service'
import { recordAudit } from '@/modules/audit/audit.service'

// The NDPA scrub of a stored Paystack event (Finance slice 11 plan §3 "0121"; NDPA 2023): the
// buyer's name, email, phone, the sender's name and account number, free-text narration and the
// customer's own metadata leave the payload; amounts, references, dates, fees, channel and the
// receiving account stay, so the money stays traceable. The change itself is 0121's
// `provider_event_scrubbed`, the only payload change `provider_events_kept` allows, once. No
// screen calls it yet: it is for a buyer's erasure request once their record has no other use.
// Finance slice 12: the payer and narration copied into Unmatched money in for the same payment
// go with it, in the same transaction (0125's unmatched_money_kept allows exactly that, once).

/** Scrubs one event; false when it is missing or was scrubbed already. Audited. */
export async function scrubProviderEvent(
  tx: DbOrTx,
  organizationId: string,
  eventId: string,
  actor: AuditActor,
): Promise<boolean> {
  const result = await tx.execute<{
    entity_id: string
    entity_name: string
    event: string
    reference: string
    queued: number
  }>(sql`
    with scrubbed as (
      update provider_events set payload = provider_event_scrubbed(payload),
        personal_data_scrubbed_at = now(), updated_at = now()
      where organization_id = ${organizationId} and id = ${eventId}
        and personal_data_scrubbed_at is null
      returning entity_id, account_ref, mode, event, reference),
    queue as (
      update unmatched_money u set payer = null, narration = null,
        personal_data_scrubbed_at = now(), updated_at = now()
      from scrubbed s, paystack_transactions t
      where t.organization_id = ${organizationId} and t.entity_id = s.entity_id
        and t.account_ref = s.account_ref and t.mode = s.mode and t.reference = s.reference
        and u.organization_id = ${organizationId} and u.paystack_transaction_id = t.id
        and u.personal_data_scrubbed_at is null
      returning u.id)
    select s.entity_id, e.name as entity_name, s.event, s.reference,
      (select count(*) from queue)::int as queued
    from scrubbed s
    join entities e on e.organization_id = ${organizationId} and e.id = s.entity_id`)
  const row = result.rows[0]
  if (!row) return false
  await recordAudit(tx, {
    organizationId,
    action: 'finance.paystack.event_scrubbed',
    actor,
    target: { type: 'entity', id: row.entity_id, label: row.entity_name },
    metadata: {
      entityId: row.entity_id,
      providerEventId: eventId,
      event: row.event,
      reference: row.reference,
      unmatchedScrubbed: row.queued,
    },
  })
  return true
}
