import { toMoneyString } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { leftQuery } from './periods'

// A company's WHT kept back and not yet remitted, every month and authority together, from the
// same totals as the Taxes month's open months (`leftQuery`). Read under the organization lock
// by archiving a company, which payments and remittances take too.

export async function whtLeftInCompany(tx: DbOrTx, org: string, entityId: string): Promise<string> {
  const result = await tx.execute<{ left: string }>(
    leftQuery(org, [{ id: entityId, name: '' }], null),
  )
  return toMoneyString(result.rows[0]?.left ?? '0')
}
