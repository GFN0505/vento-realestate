import { toMoneyString } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { REMITTANCE_REVERSE_ACTION } from './approvals-keys'
import { leftQuery } from './periods'

// A company's WHT kept back and not yet remitted, every month and authority together, from the
// same totals as the Taxes month's open months (`leftQuery`). Read under the organization lock
// by archiving a company, which payments and remittances take too.

/** A WHT remittance's reversal waiting for approval in the company (decision 0086). */
export async function whtReversalWaitingIn(tx: DbOrTx, org: string, entityId: string) {
  const result = await tx.execute<{ id: string }>(sql`
    select q.id from approval_requests q
    where q.organization_id = ${org} and q.entity_id = ${entityId}
      and q.action_key = ${REMITTANCE_REVERSE_ACTION} and q.status = 'pending'
      and q.expires_at > now()
    limit 1`)
  return result.rows.length > 0
}

export async function whtLeftInCompany(tx: DbOrTx, org: string, entityId: string): Promise<string> {
  const result = await tx.execute<{ left: string }>(
    leftQuery(org, [{ id: entityId, name: '' }], null),
  )
  return toMoneyString(result.rows[0]?.left ?? '0')
}
