import { createHash } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// Shown bank details (three ways to get paid, plan §3 rule 8, §6 M1; decision 0091): each set of
// bank accounts a payment page showed for a link, kept as shown (`payment_page_accounts`,
// append-only). One statement per page view: insert the set if it's new (`on conflict do
// nothing`), and read the link's first set and when this one was first shown. A B3 "I've sent it"
// names `id`, the set the buyer saw.

export type ShownBank = { bankName: string; accountName: string; accountNumber: string }

/**
 * The set's hash: SHA-256 (hex) of `[currency, [bank, name, number], …]` as JSON, in the page's
 * order. Changing this form would make every link's details look changed, so it never changes.
 */
export function shownAccountsHash(currency: string, accounts: readonly ShownBank[]): string {
  const canonical = [currency, ...accounts.map((a) => [a.bankName, a.accountName, a.accountNumber])]
  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex')
}

export type ShownSet = {
  /** This set's row. */
  id: string
  /** When this set was first shown on the link, or null when it is the link's first set. */
  changedAt: Date | null
}

type Row = { id: string | null; first_hash: string | null; this_at: Date | null }

/** Keeps the set shown now for this link (when new) and says whether it differs from the first. */
export async function keepShownAccounts(
  db: DbOrTx,
  link: { organizationId: string; entityId: string; linkId: string },
  currency: string,
  accounts: readonly ShownBank[],
): Promise<ShownSet | null> {
  if (accounts.length === 0) return null
  const hash = shownAccountsHash(currency, accounts)
  const json = JSON.stringify({ currency, accounts: accounts.map((a) => ({ ...a })) })
  // A second page inserting the same set at once makes this statement's insert a no-op before
  // the row is visible to its own snapshot: the next statement sees it.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const row = await keepOnce(db, link, hash, json)
    if (row?.id) {
      const changed = row.first_hash !== null && row.first_hash !== hash
      return { id: row.id, changedAt: changed && row.this_at ? new Date(row.this_at) : null }
    }
  }
  throw new Error('keepShownAccounts: no row for the shown set')
}

async function keepOnce(
  db: DbOrTx,
  link: { organizationId: string; entityId: string; linkId: string },
  hash: string,
  json: string,
): Promise<Row | undefined> {
  const { organizationId: org, linkId } = link
  // The subqueries read the table as it was before this statement: a fresh insert is in `ins`.
  const r = await db.execute<Row>(sql`
    with ins as (
      insert into payment_page_accounts (organization_id, entity_id, link_id, accounts, accounts_hash)
      values (${org}, ${link.entityId}, ${linkId}, ${json}::jsonb, ${hash})
      on conflict (organization_id, link_id, accounts_hash) do nothing
      returning id, first_shown_at)
    select coalesce((select id from ins), (select id from payment_page_accounts
        where organization_id = ${org} and link_id = ${linkId} and accounts_hash = ${hash})) as id,
      (select accounts_hash from payment_page_accounts
        where organization_id = ${org} and link_id = ${linkId}
        order by first_shown_at, id limit 1) as first_hash,
      coalesce((select first_shown_at from ins), (select first_shown_at from payment_page_accounts
        where organization_id = ${org} and link_id = ${linkId} and accounts_hash = ${hash})) as this_at`)
  return r.rows[0]
}
