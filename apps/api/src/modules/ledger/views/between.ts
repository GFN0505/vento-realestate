import { type Between, type BetweenPair, type betweenInput, Decimal } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { companyInScopeForRead } from '../openings/round'
import type { ViewsCtx } from './journals'
import { uuidList } from './rows'

// Between companies (Finance slice 5 plan §5, owner Q6 and Q10; decision 0074): for each pair of
// companies, A's net on the intercompany accounts (subtypes due from and due to related
// companies) naming B, against B's naming A, as at a day, each from its own books. Not
// consolidated, and nothing stored: one grouped pass over the lines on those accounts, which are
// few, on the account-and-date index. Every sum is a Decimal; the difference is `aNet + bNet`, so
// two books that agree add to zero.
//
// A pair shows only when the viewer's companies include both sides. A pair with one side outside
// them is counted (`hiddenPairs`) and neither side's amount leaves this function. Lines naming
// no company (posted before 0100 made the other company required) are listed per company,
// account and source, since no pair can count them.

type Input = z.output<typeof betweenInput>

type CompanyRow = { id: string; name: string; archived: boolean; started: boolean }
type NetRow = { entity_id: string; counterparty_entity_id: string; net: string }
type UntaggedRow = {
  entity_id: string
  account_name: string
  opening: boolean
  amount: string
}

const SUBTYPES = sql`('intercompany_receivable', 'intercompany_payable')`

async function companies(tx: DbOrTx, organizationId: string) {
  const result = await tx.execute<CompanyRow>(sql`
    select e.id, e.name, e.archived_at is not null as archived,
      coalesce(b.started_at is not null, false) as started
    from entities e
    left join books_settings b on b.organization_id = e.organization_id and b.entity_id = e.id
    where e.organization_id = ${organizationId}
    order by e.name, e.id
  `)
  return result.rows
}

/** The intercompany accounts' ids (children included: the subtype is on the account). */
async function intercompanyAccounts(tx: DbOrTx, organizationId: string) {
  const result = await tx.execute<{ id: string }>(sql`
    select id from ledger_accounts
    where organization_id = ${organizationId} and subtype::text in ${SUBTYPES}
  `)
  return result.rows.map((r) => r.id)
}

/**
 * Each company's net naming each other company, up to `asAt`, over the whole organization. The
 * planner takes the partial counterparty index (only lines naming a company) or the
 * account-and-date one; the perf test checks by EXPLAIN that it never scans journal_lines.
 */
export function netsQuery(
  organizationId: string,
  entityIds: string[],
  accountIds: string[],
  asAt: string,
): SQL {
  return sql`
    select l.entity_id, l.counterparty_entity_id, sum(l.debit - l.credit)::text as net
    from journal_lines l
    where l.organization_id = ${organizationId}
      and l.entity_id in (${uuidList(entityIds)})
      and l.account_id in (${uuidList(accountIds)})
      and l.entry_date <= ${asAt}
      and l.counterparty_entity_id is not null
      and l.counterparty_entity_id <> l.entity_id
    group by l.entity_id, l.counterparty_entity_id
  `
}

/** Lines naming no company, per company in scope, account and source, where they don't net out. */
async function untaggedRows(
  tx: DbOrTx,
  organizationId: string,
  entityIds: string[],
  accountIds: string[],
  asAt: string,
) {
  const result = await tx.execute<UntaggedRow>(sql`
    select l.entity_id, a.code || ' ' || a.name as account_name,
      (e.source_type = 'opening_balance') as opening, sum(l.debit - l.credit)::text as amount
    from journal_lines l
    join journal_entries e on e.organization_id = l.organization_id and e.id = l.entry_id
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where l.organization_id = ${organizationId}
      and l.entity_id in (${uuidList(entityIds)})
      and l.account_id in (${uuidList(accountIds)})
      and l.entry_date <= ${asAt}
      and l.counterparty_entity_id is null
    group by l.entity_id, a.code, a.name, (e.source_type = 'opening_balance')
    having sum(l.debit - l.credit) <> 0
    order by a.code, l.entity_id
  `)
  return result.rows
}

type Side = { id: string; name: string }

function pairOf(a: Side, b: Side, net: Map<string, Decimal>): BetweenPair {
  const aNet = net.get(`${a.id}:${b.id}`) ?? new Decimal(0)
  const bNet = net.get(`${b.id}:${a.id}`) ?? new Decimal(0)
  const difference = aNet.plus(bNet)
  return {
    a,
    b,
    aNet: aNet.toFixed(2),
    bNet: bNet.toFixed(2),
    difference: difference.toFixed(2),
    agrees: difference.isZero(),
  }
}

/** The page. NOT_FOUND: `entityId` outside the viewer's companies or the organization. */
export async function betweenCompanies(ctx: ViewsCtx, input: Input): Promise<Between> {
  return consistentRead(ctx.db, async (tx) => {
    const org = ctx.organizationId
    if (input.entityId) await companyInScopeForRead(tx, ctx, input.entityId)
    const all = await companies(tx, org)
    const limit = ctx.member.entityIds
    const visible = (id: string) => limit === null || limit.includes(id)
    const byId = new Map(all.map((c) => [c.id, c]))
    const accounts = await intercompanyAccounts(tx, org)
    const started = all.filter((c) => c.started).map((c) => c.id)
    const scoped = started.filter(visible)
    const ok = accounts.length > 0 && started.length > 0
    const rows = ok
      ? (await tx.execute<NetRow>(netsQuery(org, started, accounts, input.asAt))).rows
      : []
    const net = new Map(
      rows.map((r) => [`${r.entity_id}:${r.counterparty_entity_id}`, new Decimal(r.net)]),
    )
    // Every unordered pair with a line either way, keyed in name order.
    const keys = new Map<string, [CompanyRow, CompanyRow]>()
    for (const r of rows) {
      const x = byId.get(r.entity_id)
      const y = byId.get(r.counterparty_entity_id)
      if (!x || !y) continue
      const [a, b] = x.name < y.name || (x.name === y.name && x.id < y.id) ? [x, y] : [y, x]
      keys.set(`${a.id}:${b.id}`, [a, b])
    }
    const touches = (a: CompanyRow, b: CompanyRow) =>
      !input.entityId || a.id === input.entityId || b.id === input.entityId
    const pairs: BetweenPair[] = []
    let hiddenPairs = 0
    for (const [a, b] of keys.values()) {
      if (!touches(a, b)) continue
      const seen = [visible(a.id), visible(b.id)]
      if (seen[0] && seen[1]) {
        // The filtered company first, so its net reads as "A's".
        const [first, second] = b.id === input.entityId ? [b, a] : [a, b]
        pairs.push(
          pairOf({ id: first.id, name: first.name }, { id: second.id, name: second.name }, net),
        )
      } else if (seen[0] || seen[1]) {
        hiddenPairs += 1
      }
    }
    const inScope = input.entityId ? scoped.filter((id) => id === input.entityId) : scoped
    const loose =
      ok && inScope.length > 0 ? await untaggedRows(tx, org, inScope, accounts, input.asAt) : []
    const untagged = loose.map((r) => ({
      entityId: r.entity_id,
      name: byId.get(r.entity_id)?.name ?? '',
      accountName: r.account_name,
      amount: new Decimal(r.amount).toFixed(2),
      source: r.opening ? ('opening_balance' as const) : ('posted' as const),
    }))
    const shown = new Set(pairs.flatMap((p) => [p.a.id, p.b.id]))
    const notStarted = all
      .filter((c) => !c.started && !c.archived && visible(c.id))
      .filter((c) => !input.entityId || c.id === input.entityId || shown.has(c.id))
      .map((c) => ({ entityId: c.id, name: c.name }))
    return { asAt: input.asAt, pairs, untagged, hiddenPairs, notStarted }
  })
}
