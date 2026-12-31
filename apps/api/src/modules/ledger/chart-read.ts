import {
  type AccountClass,
  type AccountRow,
  type AccountSubtype,
  CHART_TEMPLATE_VERSION,
  type ChartList,
  type CollectionAccountKind,
  type Currency,
  type LedgerDimension,
  type listChartInput,
  type PostingRole,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { rawAccountLabel } from '@/lib/collection-accounts'
import { notFound } from '@/lib/errors'
import { likePattern } from '@/lib/like'
import { ensureLedgerReady } from './chart-setup'

// The Chart of accounts read (Finance slice 2 plan §4, §6). The chart is the organization's, so
// every account shows to anyone with Accounting view, except bank accounts' own ledger accounts,
// which show only within the viewer's companies (as their bank accounts do). `off` names only
// companies in scope. Three queries a page, whatever its size: the page, the counts and the
// page's switched-off rows.

export type ChartCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>

type Filters = {
  entityId?: string
  q?: string
  class?: AccountClass
  show?: 'active' | 'archived' | 'all'
  id?: string
}

type Raw = {
  id: string
  code: string
  name: string
  class: AccountClass
  subtype: AccountSubtype
  parent_id: string | null
  is_control: boolean
  under_control: boolean
  required_dimensions: LedgerDimension[]
  revalues: boolean
  currency: Currency | null
  collection_account_id: string | null
  entity_id: string | null
  bank_kind: CollectionAccountKind | null
  bank_name: string | null
  bank_account_name: string | null
  account_number: string | null
  archived: boolean
  version: number
  roles: PostingRole[]
  has_lines: boolean
}

const ids = (list: readonly string[]) =>
  list.length
    ? sql.join(
        list.map((v) => sql`${v}::uuid`),
        sql`, `,
      )
    : sql`null::uuid`

/** The member's companies (null = every company), narrowed to the one chosen. */
function companyLimit(ctx: ChartCtx, entityId?: string): string[] | null {
  const limit = ctx.member.entityIds
  if (!entityId) return limit
  return limit === null || limit.includes(entityId) ? [entityId] : []
}

/** Which accounts the viewer sees, before `show`. */
function visible(ctx: ChartCtx, f: Filters): SQL {
  const limit = companyLimit(ctx, f.entityId)
  const parts: SQL[] = [sql`a.organization_id = ${ctx.organizationId}`]
  if (limit !== null) parts.push(sql`(a.entity_id is null or a.entity_id in (${ids(limit)}))`)
  if (f.id) parts.push(sql`a.id = ${f.id}`)
  if (f.class) parts.push(sql`a.class = ${f.class}`)
  if (f.q) {
    parts.push(sql`(a.code like ${`${f.q.replace(/[\\%_]/g, '\\$&')}%`}
      or a.name ilike ${likePattern(f.q)})`)
  }
  return sql.join(parts, sql` and `)
}

const SHOW: Record<NonNullable<Filters['show']>, SQL> = {
  active: sql`a.archived_at is null`,
  archived: sql`a.archived_at is not null`,
  all: sql`true`,
}

async function pageRows(tx: DbOrTx, where: SQL, limit: number, offset: number): Promise<Raw[]> {
  const result = await tx.execute<Raw>(sql`
    with roles as (
      select r.account_id, array_agg(r.role::text order by r.role::text) as roles
      from ledger_posting_roles r
      join ledger_accounts a on a.organization_id = r.organization_id and a.id = r.account_id
      where ${where}
      group by r.account_id
    )
    select a.id, a.code, a.name, a.class, a.subtype, a.parent_id, a.is_control, a.revalues,
      coalesce(p.is_control, false) as under_control,
      a.required_dimensions::text[] as required_dimensions,
      a.currency, a.collection_account_id, a.entity_id, ca.kind::text as bank_kind,
      ca.bank_name, ca.account_name as bank_account_name, ca.account_number,
      a.archived_at is not null as archived, a.version,
      coalesce(roles.roles, '{}') as roles,
      -- By company from the lines themselves (archived companies too), one index probe each.
      exists (select 1 from entities e
        join journal_lines l on l.organization_id = e.organization_id
          and l.entity_id = e.id and l.account_id = a.id
        where e.organization_id = a.organization_id) as has_lines
    from ledger_accounts a
    left join ledger_accounts p on p.organization_id = a.organization_id and p.id = a.parent_id
    left join collection_accounts ca
      on ca.organization_id = a.organization_id and ca.id = a.collection_account_id
    left join roles on roles.account_id = a.id
    where ${where}
    order by a.code
    limit ${limit} offset ${offset}
  `)
  return result.rows
}

type Head = { active: number; archived: number; template_version: number | null }

type SwitchedOff = { account_id: string; entity_id: string }

/**
 * The live companies in scope where each of the page's accounts is switched off. Accounts are on
 * by default, so only the exceptions travel (a bank account's own is on in its company only).
 */
async function switchedOff(
  tx: DbOrTx,
  ctx: ChartCtx,
  accountIds: readonly string[],
  entityId?: string,
): Promise<Map<string, string[]>> {
  const byAccount = new Map<string, string[]>()
  const limit = companyLimit(ctx, entityId)
  if (accountIds.length === 0 || (limit !== null && limit.length === 0)) return byAccount
  const result = await tx.execute<SwitchedOff>(sql`
    select c.account_id, c.entity_id
    from ledger_account_companies c
    join entities e on e.organization_id = c.organization_id and e.id = c.entity_id
    where c.organization_id = ${ctx.organizationId} and e.archived_at is null
      and c.switched_off_at is not null
      and c.account_id in (${ids(accountIds)})
      ${limit === null ? sql`` : sql`and c.entity_id in (${ids(limit)})`}
    order by e.name, e.id
  `)
  for (const r of result.rows) {
    byAccount.set(r.account_id, [...(byAccount.get(r.account_id) ?? []), r.entity_id])
  }
  return byAccount
}

function toRow(r: Raw, off: string[]): AccountRow {
  const bank =
    r.collection_account_id && r.entity_id
      ? {
          id: r.collection_account_id,
          entityId: r.entity_id,
          label: rawAccountLabel({
            kind: r.bank_kind ?? 'bank',
            bank_name: r.bank_name ?? '',
            account_name: r.bank_account_name ?? '',
            account_number: r.account_number,
          }),
          gateway: r.bank_kind === 'gateway',
        }
      : null
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    class: r.class,
    subtype: r.subtype,
    parentId: r.parent_id,
    isControl: r.is_control,
    underControl: r.under_control,
    requiredDimensions: r.required_dimensions,
    revalues: r.revalues,
    currency: r.currency,
    bankAccount: bank,
    roles: r.roles,
    off,
    archived: r.archived,
    hasLines: r.has_lines,
    version: r.version,
  }
}

/** One account as the chart shows it to this viewer; NOT_FOUND outside what they see. */
export async function accountRowOf(tx: DbOrTx, ctx: ChartCtx, id: string): Promise<AccountRow> {
  const [raw] = await pageRows(tx, sql`${visible(ctx, { id })}`, 1, 0)
  if (!raw) throw notFound()
  const off = await switchedOff(tx, ctx, [raw.id])
  return toRow(raw, off.get(raw.id) ?? [])
}

/** A live company in the organization and in the member's scope; NOT_FOUND otherwise. */
export async function assertCompanyInScope(
  tx: DbOrTx,
  ctx: ChartCtx,
  entityId: string,
): Promise<{ name: string }> {
  const limit = ctx.member.entityIds
  if (limit !== null && !limit.includes(entityId)) throw notFound()
  const result = await tx.execute<{ name: string }>(sql`
    select name from entities
    where organization_id = ${ctx.organizationId} and id = ${entityId} and archived_at is null
  `)
  const row = result.rows[0]
  if (!row) throw notFound()
  return row
}

const empty = (input: z.output<typeof listChartInput>, setUpNow = false): ChartList => ({
  items: [],
  page: input.page,
  pageSize: input.pageSize,
  total: 0,
  templateVersion: CHART_TEMPLATE_VERSION,
  setUpNow,
  counts: { active: 0, archived: 0 },
})

/**
 * The chart, setting the ledger up first (template on first open, new companies, new bank
 * accounts) in the same transaction. A member limited to projects gets an empty page and sets
 * nothing up (decision 0060).
 */
export async function listChart(
  ctx: ChartCtx & Pick<ServiceContext, 'organizationName'>,
  input: z.output<typeof listChartInput>,
): Promise<ChartList> {
  if (ctx.member.projectIds !== null) return empty(input)
  return ctx.db.transaction(async (tx) => {
    if (input.entityId) await assertCompanyInScope(tx, ctx, input.entityId)
    const { setUpNow } = await ensureLedgerReady(tx, {
      organizationId: ctx.organizationId,
      ...actorOf(ctx),
    })
    if (ctx.member.entityIds?.length === 0) return empty(input, setUpNow)
    const base = visible(ctx, input)
    const where = sql`${base} and ${SHOW[input.show]}`
    const offset = (input.page - 1) * input.pageSize
    // One after another: a transaction is one connection.
    const rows = await pageRows(tx, where, input.pageSize, offset)
    const counted = await tx.execute<Head>(sql`
      select count(*) filter (where a.archived_at is null)::int as active,
        count(*) filter (where a.archived_at is not null)::int as archived,
        (select c.template_version from ledger_charts c
          where c.organization_id = ${ctx.organizationId}) as template_version
      from ledger_accounts a where ${base}
    `)
    const head = counted.rows[0]
    const counts = { active: head?.active ?? 0, archived: head?.archived ?? 0 }
    const off = await switchedOff(
      tx,
      ctx,
      rows.map((r) => r.id),
      input.entityId,
    )
    const total =
      input.show === 'active'
        ? counts.active
        : input.show === 'archived'
          ? counts.archived
          : counts.active + counts.archived
    return {
      items: rows.map((r) => toRow(r, off.get(r.id) ?? [])),
      page: input.page,
      pageSize: input.pageSize,
      total,
      templateVersion: head?.template_version ?? CHART_TEMPLATE_VERSION,
      setUpNow,
      counts,
    }
  })
}
