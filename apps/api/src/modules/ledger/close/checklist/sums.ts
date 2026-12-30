import { Decimal, type PostingRole } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { uuidArray } from '../../openings/sql'

// The ledger side of the close checks (Finance slice 6 plan §5 "Checklist"): which account a
// posting role maps to, and an account's lines summed as at a day, in total or per dimension.
// Every sum is on the account-and-date index (0098 covers debit and credit, so a total is an
// index-only scan); a per-dimension sum reads the line for its dimension. Amounts are Decimal
// strings from Postgres numeric, never floats.

export type RoleAccount = { id: string; code: string; name: string }

/** The account each role maps to in the organization (0059); a role mapped to none is left out. */
export async function roleAccounts(
  tx: DbOrTx,
  organizationId: string,
  roles: readonly PostingRole[],
): Promise<Map<PostingRole, RoleAccount>> {
  if (roles.length === 0) return new Map()
  const result = await tx.execute<{
    role: PostingRole
    id: string
    code: string
    name: string
  }>(sql`
    select r.role, a.id, a.code, a.name from ledger_posting_roles r
    join ledger_accounts a on a.organization_id = r.organization_id and a.id = r.account_id
    where r.organization_id = ${organizationId}
      and r.role::text in (${sql.join(
        roles.map((r) => sql`${r}`),
        sql`, `,
      )})`)
  return new Map(result.rows.map((r) => [r.role, { id: r.id, code: r.code, name: r.name }]))
}

/** Credit less debit: what a liability or equity account holds (negative: a debit balance). */
export async function heldOn(
  tx: DbOrTx,
  o: { organizationId: string; entityId: string; accountId: string; through: string },
): Promise<Decimal> {
  const result = await tx.execute<{ net: string | null }>(sql`
    select (sum(l.credit) - sum(l.debit))::text as net from journal_lines l
    where l.organization_id = ${o.organizationId} and l.entity_id = ${o.entityId}
      and l.account_id = ${o.accountId} and l.entry_date <= ${o.through}`)
  return new Decimal(result.rows[0]?.net ?? 0)
}

/** The line dimensions a control account is reconciled by. */
export type KeyColumns = 'subscription_id' | 'project_id' | 'contact_id' | 'contact_id, project_id'

/**
 * Credit less debit per dimension as at `through`, keyed by the dimensions' ids joined with ':'
 * ('' for none). Grouped on the raw columns (no casts per line: the per-sale sum reads every line
 * on 2200). `more` narrows the lines and may name the line's entry `e`, joined only then.
 */
export async function heldBy(
  tx: DbOrTx,
  o: {
    organizationId: string
    entityId: string
    accountId: string
    through: string
    by: KeyColumns
    more?: SQL
    /** `more` names the line's entry `e` (the default); false when it reads the line alone. */
    entryJoin?: boolean
  },
): Promise<Map<string, Decimal>> {
  const two = o.by === 'contact_id, project_id'
  const joinEntry = o.more !== undefined && o.entryJoin !== false
  const cols = two
    ? sql`l.contact_id as k, l.project_id as k2`
    : sql.raw(`l.${o.by} as k, null as k2`)
  const group = two ? sql`l.contact_id, l.project_id` : sql.raw(`l.${o.by}`)
  const result = await tx.execute<{ k: string | null; k2: string | null; net: string }>(sql`
    select ${cols}, (sum(l.credit) - sum(l.debit))::text as net
    from journal_lines l
    ${joinEntry ? sql`join journal_entries e on e.organization_id = l.organization_id and e.id = l.entry_id` : sql``}
    where l.organization_id = ${o.organizationId} and l.entity_id = ${o.entityId}
      and l.account_id = ${o.accountId} and l.entry_date <= ${o.through}
      ${o.more ? sql`and ${o.more}` : sql``}
    group by ${group}`)
  const keyOf = (r: { k: string | null; k2: string | null }) =>
    two ? `${r.k ?? ''}:${r.k2 ?? ''}` : (r.k ?? '')
  return new Map(result.rows.map((r) => [keyOf(r), new Decimal(r.net)]))
}

export type Difference = {
  key: string
  ledger: Decimal
  records: Decimal
  difference: Decimal
  /** How much is out, never netted: |difference|, or the sum of its parts' for a merged one. */
  size: Decimal
}

/** The largest first, then by key (stable). */
export const bySize = (a: Difference, b: Difference) =>
  b.size.comparedTo(a.size) || (a.key < b.key ? -1 : 1)

/** Each key whose ledger and records differ, the largest difference first. */
export function differences(
  ledger: ReadonlyMap<string, Decimal>,
  records: ReadonlyMap<string, Decimal>,
): Difference[] {
  const keys = new Set([...ledger.keys(), ...records.keys()])
  const out: Difference[] = []
  for (const key of keys) {
    const l = ledger.get(key) ?? new Decimal(0)
    const r = records.get(key) ?? new Decimal(0)
    const difference = l.minus(r)
    if (!difference.isZero())
      out.push({ key, ledger: l, records: r, difference, size: difference.abs() })
  }
  return out.sort(bySize)
}

/** The total of the differences, each counted however it leans (so two never cancel out). */
export const totalOf = (ds: readonly Difference[]) =>
  ds.reduce((t, d) => t.plus(d.size), new Decimal(0))

/** Contacts' names by id (a key of '' names no one). */
export async function vendorNames(
  tx: DbOrTx,
  organizationId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const real = ids.filter((id) => id !== '')
  if (real.length === 0) return new Map()
  const result = await tx.execute<{ id: string; name: string }>(sql`
    select id, name from contacts
    where organization_id = ${organizationId} and id = any(${uuidArray(real)})`)
  return new Map(result.rows.map((r) => [r.id, r.name]))
}
