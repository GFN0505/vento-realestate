import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  keepShownAccounts,
  type ShownBank,
  shownAccountsHash,
} from '@/modules/payments/shown-accounts'

// Which bank details the buyer saw (plan §3 rule 8; security review S4). The page's form carries
// the set it drew; the POST takes it only when it is this link's own. Without it (an old form),
// the link's newest set is the one last drawn. Finance's account may have changed while the
// buyer was in their bank's app: the notice still names what they saw, and says it changed.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Link = { organizationId: string; entityId: string; linkId: string }

export async function seenSet(
  db: DbOrTx,
  link: Link,
  typed: string,
  currency: string,
  now: readonly ShownBank[],
): Promise<{ shownAccountsId: string; shownChanged: boolean } | null> {
  const mine = UUID.test(typed) ? sql`and id = ${typed}::uuid` : sql``
  const picked = async (which: typeof mine) =>
    (
      await db.execute<{ id: string; accounts_hash: string }>(sql`
        select id, accounts_hash from payment_page_accounts
        where organization_id = ${link.organizationId} and link_id = ${link.linkId} ${which}
        order by first_shown_at desc, id desc limit 1`)
    ).rows[0]
  const row = (UUID.test(typed) ? await picked(mine) : undefined) ?? (await picked(sql``))
  if (row) {
    const same = now.length > 0 && shownAccountsHash(currency, now) === row.accounts_hash
    return { shownAccountsId: row.id, shownChanged: !same }
  }
  const kept = await keepShownAccounts(db, link, currency, now)
  return kept ? { shownAccountsId: kept.id, shownChanged: false } : null
}
