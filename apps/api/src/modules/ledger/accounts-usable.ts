import { LEDGER_DIMENSIONS, type LedgerDimension } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { DraftLine, LineDims } from './lines'

// What an approval's execute re-checks before it posts lines it was sent (opening balances,
// manual journals; Finance slice 5 plan §5): every account still on in the company and not
// archived, and every detail each account requires today on its line. The line guard
// (journal_lines_valid) would refuse either at insert; checking first lets execute expire the
// request with words the maker can act on.

const uuids = (values: readonly string[]) =>
  sql.join(
    values.map((id) => sql`${id}::uuid`),
    sql`, `,
  )

/** Any account the entry would post to that is archived or off in the company now. */
export async function unusableAccount(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  accountIds: readonly string[],
): Promise<{ code: string; name: string } | null> {
  const unique = [...new Set(accountIds)]
  if (unique.length === 0) return null
  const result = await tx.execute<{ code: string; name: string }>(sql`
    select a.code, a.name from ledger_accounts a
    left join ledger_account_companies c on c.organization_id = a.organization_id
      and c.entity_id = ${entityId} and c.account_id = a.id
    where a.organization_id = ${organizationId}
      and a.id in (${uuids(unique)})
      and (a.archived_at is not null or c.account_id is null or c.switched_off_at is not null)
    order by a.code
    limit 1
  `)
  return result.rows[0] ?? null
}

const CARRIED: Record<LedgerDimension, keyof LineDims> = {
  project: 'projectId',
  phase: 'phaseId',
  subscription: 'subscriptionId',
  contact: 'contactId',
  counterparty_entity: 'counterpartyEntityId',
  bank_account: 'collectionAccountId',
}

export type MissingDimension = { code: string; name: string; dimension: LedgerDimension }

/**
 * The first line (in order) on an account that now requires a detail the line doesn't carry,
 * with the account and the detail. `accounts` are the lines' accounts, in line order.
 */
export async function missingDimension(
  tx: DbOrTx,
  organizationId: string,
  lines: readonly Pick<DraftLine, 'dims'>[],
  accounts: readonly string[],
): Promise<MissingDimension | null> {
  const unique = [...new Set(accounts)]
  if (unique.length === 0) return null
  const result = await tx.execute<{ id: string; code: string; name: string; required: string[] }>(
    sql`select id, code, name, required_dimensions::text[] as required from ledger_accounts
      where organization_id = ${organizationId} and id in (${uuids(unique)})
        and cardinality(required_dimensions) > 0`,
  )
  const byId = new Map(result.rows.map((r) => [r.id, r]))
  for (const [i, line] of lines.entries()) {
    const account = byId.get(accounts[i] ?? '')
    if (!account) continue
    const missing = account.required
      .filter((d): d is LedgerDimension => (LEDGER_DIMENSIONS as readonly string[]).includes(d))
      .find((d) => !line.dims[CARRIED[d]])
    if (missing) return { code: account.code, name: account.name, dimension: missing }
  }
  return null
}
