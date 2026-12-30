import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// Who needs a virtual account (plan §2 rule 9; decision 0088): each contact with an `offered` or
// `active` naira sale in a company whose connection is live with virtual accounts available, and
// with no `pending`, `active` or `failed` row there. Worked out from the sales, so every way a
// sale is made (the sheet, an import, an accepted application) is covered without Sales calling
// Finance. One statement inserts them; a second re-queues failures the contact has since fixed.

/** Contacts the sweep found and the fixed failures it re-queued. */
export type Seeded = { inserted: number; requeued: number }

/** A contact that still lacks what Paystack needs, as SQL on `c` (mirrors names.ts). */
const stillMissing = sql`case va.failure
    when 'missing_email' then coalesce(btrim(c.email), '') = ''
    when 'missing_phone' then c.phone_key is null
    when 'name_incomplete' then position(' ' in btrim(regexp_replace(c.name, '\\s+', ' ', 'g'))) = 0
    else true end`

/** `seedNeeded(tx, org)`: inserts pending rows for the organization's buyers who need one. */
export async function seedNeeded(
  db: DbOrTx,
  organizationId: string,
  o: { entityId?: string } = {},
): Promise<Seeded> {
  const only = o.entityId ? sql`and c.entity_id = ${o.entityId}` : sql``
  const inserted = await db.execute(sql`
    insert into virtual_accounts (organization_id, entity_id, contact_id, connection_id)
    select distinct s.organization_id, s.entity_id, s.contact_id, c.id
    from paystack_connections c
    join subscriptions s on s.organization_id = c.organization_id and s.entity_id = c.entity_id
    where c.organization_id = ${organizationId} and c.status = 'live'
      and c.dva_status = 'available' ${only}
      and s.status in ('offered', 'active') and s.currency = 'NGN'
      and not exists (select 1 from virtual_accounts va
        where va.organization_id = s.organization_id and va.entity_id = s.entity_id
          and va.contact_id = s.contact_id and va.status in ('pending', 'active', 'failed'))
    on conflict (organization_id, entity_id, contact_id)
      where status in ('pending', 'active', 'failed') do nothing`)
  // A contact fixed since (a phone added, the full name, an email): back to pending at once, if
  // they still have an open naira sale there (else no account is made, so the limit is spared).
  const requeued = await db.execute(sql`
    update virtual_accounts va set status = 'pending', failure = null, provider_message = null,
      attempts = 0, throttles = 0, next_attempt_at = now(), updated_at = now()
    from contacts c
    where va.organization_id = ${organizationId} and va.status = 'failed'
      and va.failure in ('missing_email', 'missing_phone', 'name_incomplete')
      ${o.entityId ? sql`and va.entity_id = ${o.entityId}` : sql``}
      and c.organization_id = va.organization_id and c.id = va.contact_id
      and not (${stillMissing})
      and exists (select 1 from subscriptions s
        where s.organization_id = va.organization_id and s.entity_id = va.entity_id
          and s.contact_id = va.contact_id and s.status in ('offered', 'active')
          and s.currency = 'NGN')`)
  return { inserted: inserted.rowCount ?? 0, requeued: requeued.rowCount ?? 0 }
}

/** Organizations with a live connection offering virtual accounts (the sweep's list). */
export async function organizationsWithLiveConnections(db: DbOrTx): Promise<string[]> {
  const result = await db.execute<{ organization_id: string }>(sql`
    select distinct organization_id from paystack_connections
    where status = 'live' and dva_status = 'available'`)
  return result.rows.map((r) => r.organization_id)
}

/**
 * The organization's companies with due rows and a live, unflagged connection that Paystack
 * hasn't asked to wait (the runner's).
 */
export async function companiesDue(
  db: DbOrTx,
  organizationId: string,
  now: Date,
): Promise<string[]> {
  const result = await db.execute<{ entity_id: string }>(sql`
    select c.entity_id from paystack_connections c
    where c.organization_id = ${organizationId} and c.status = 'live'
      and c.dva_status = 'available' and c.flag is null
      and not exists (select 1 from virtual_account_runners r
        where r.organization_id = c.organization_id and r.connection_id = c.id
          and r.paused_until > ${now.toISOString()}::timestamptz)
      and exists (select 1 from virtual_accounts va
        where va.organization_id = c.organization_id and va.entity_id = c.entity_id
          and va.status = 'pending' and va.next_attempt_at <= ${now.toISOString()}::timestamptz)
    order by c.entity_id`)
  return result.rows.map((r) => r.entity_id)
}
