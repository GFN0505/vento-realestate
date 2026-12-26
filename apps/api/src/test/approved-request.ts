import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// Ledger tests that write manual journal entries straight to the tables need an approval request
// for them to name: 0099's `journal_entries_manual_approved` refuses a manual entry without one
// (decision 0074: a manual journal never posts on one person's word). One approved request per
// organization, made by its owner, cached by organization id (each test's organization is new).

const made = new Map<string, string>()

/** An approved `finance.journal.post` request in the organization, for test entries to name. */
export async function approvedJournalRequest(tx: DbOrTx, organizationId: string): Promise<string> {
  const cached = made.get(organizationId)
  if (cached) {
    const still = await tx.execute(sql`select 1 from approval_requests
      where organization_id = ${organizationId} and id = ${cached}`)
    if (still.rows.length) return cached
  }
  const result = await tx.execute<{ id: string }>(sql`
    insert into approval_requests (organization_id, action_key, module, subject_type, subject_id,
      payload, summary, reason, maker_member_id, maker_user_id, maker_name, status, step_count,
      policy, expires_at, decided_at)
    select ${organizationId}, 'finance.journal.post', 'accounting', 'journal_draft', uuidv7(),
      '{}'::jsonb, '{}'::jsonb, 'Test journal', m.id, m.user_id, u.name, 'approved', 1,
      'Post a manual journal needs approval by Finance or Owner.', now() + interval '1 day', now()
    from members m join roles r on r.organization_id = m.organization_id and r.id = m.role_id
    join users u on u.id = m.user_id
    where m.organization_id = ${organizationId} and r.key = 'owner'
    order by m.created_at limit 1
    returning id
  `)
  const id = result.rows[0]?.id
  if (!id) throw new Error('approvedJournalRequest: the organization has no owner')
  made.set(organizationId, id)
  return id
}
