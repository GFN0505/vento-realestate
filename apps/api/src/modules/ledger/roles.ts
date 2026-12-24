import type { PostingRole } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { PgTransaction } from 'drizzle-orm/pg-core'
import type { DbOrTx } from '@/db/client'
import { conflict } from '@/lib/errors'
import { ensureLedgerReady, type LedgerActor } from './chart-setup'
import type { DraftLine } from './lines'

// Code posts to roles, never to codes (decision 0059): one read of the organization's role map
// per transaction (cached on the transaction object, so a register import posting many openings
// reads it once), and each company bank account's own ledger account by its bank account. A bank
// account added since the ledger was set up gets its child here (ensureLedgerReady), in the
// posting's transaction. A role with no account is a broken chart: it throws and rolls back.
//
// Lock order (one order everywhere: books_settings, then ledger_charts). `post` already holds the
// company's books row FOR SHARE when it gets here, and only then can ensureLedgerReady take
// `ledger_charts … FOR UPDATE` (bank-children.ts). PR 4's archive and switch-off take
// `books_settings … FOR UPDATE` first and `ledger_charts … FOR UPDATE` second, so neither can wait
// on the other in the opposite order.

const roleCache = new WeakMap<object, Map<string, Map<PostingRole, string>>>()

async function roleMap(tx: DbOrTx, organizationId: string): Promise<Map<PostingRole, string>> {
  // Cached only on a transaction: a pool or a wrapper outlives it, and a remap would go unseen.
  const cacheable = tx instanceof PgTransaction
  const byOrg = (cacheable && roleCache.get(tx)) || new Map<string, Map<PostingRole, string>>()
  if (cacheable) roleCache.set(tx, byOrg)
  const cached = byOrg.get(organizationId)
  if (cached) return cached
  const result = await tx.execute<{ role: PostingRole; account_id: string }>(sql`
    select role::text as role, account_id from ledger_posting_roles
    where organization_id = ${organizationId}
  `)
  const map = new Map(result.rows.map((r) => [r.role, r.account_id]))
  byOrg.set(organizationId, map)
  return map
}

type Child = { id: string; collection_account_id: string; label: string; archived: boolean }

/** Each bank account's own ledger account; an archived one is refused in words (not by the guard). */
async function bankChildren(
  tx: DbOrTx,
  organizationId: string,
  bankIds: readonly string[],
): Promise<Map<string, string>> {
  if (bankIds.length === 0) return new Map()
  const result = await tx.execute<Child>(sql`
    select id, collection_account_id, code || ' ' || name as label,
      archived_at is not null as archived
    from ledger_accounts
    where organization_id = ${organizationId}
      and collection_account_id in (${sql.join(
        bankIds.map((b) => sql`${b}`),
        sql`, `,
      )})
  `)
  const archived = result.rows.find((r) => r.archived)
  if (archived) {
    throw conflict(
      'ledger_account_archived',
      `${archived.label} is archived in the chart of accounts. Restore it, then try again.`,
    )
  }
  return new Map(result.rows.map((r) => [r.collection_account_id, r.id]))
}

/** The account each line posts to, in line order. */
export async function resolveAccounts(
  tx: DbOrTx,
  actor: LedgerActor,
  lines: readonly DraftLine[],
): Promise<string[]> {
  const { organizationId } = actor
  const banks = [...new Set(lines.flatMap((l) => ('bank' in l.target ? [l.target.bank] : [])))]
  let children = await bankChildren(tx, organizationId, banks)
  if (banks.some((b) => !children.has(b))) {
    await ensureLedgerReady(tx, actor)
    children = await bankChildren(tx, organizationId, banks)
  }
  const roles = lines.some((l) => 'role' in l.target) ? await roleMap(tx, organizationId) : null
  return lines.map((l) => {
    const t = l.target
    const id =
      'accountId' in t ? t.accountId : 'bank' in t ? children.get(t.bank) : roles?.get(t.role)
    if (!id) throw new Error(`No ledger account for ${JSON.stringify(t)}`)
    return id
  })
}
