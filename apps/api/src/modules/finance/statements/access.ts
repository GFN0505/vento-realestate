import {
  type Currency,
  collectionAccountLabel,
  type SavedStatementMapping,
  STATEMENT_MESSAGES,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { conflict, notFound } from '@/lib/errors'
import { assertOwnStaged, type ImportJob, loadJob } from '@/modules/imports/import-jobs'

// Who reaches which bank account, statement and line (Finance slice 14 plan §6): the account's
// company in the member's scope; a member limited to projects reaches none (company money, as
// Unmatched money in). Another organization's id, or one outside scope, is NOT_FOUND. The
// feature (`finance.bank_import`) is the contract's gate.

export const KIND = 'bank_statement' as const

type Ctx = Pick<ServiceContext, 'organizationId' | 'member'>

/** `and <alias>.entity_id in (…)` for the member's companies; null when they reach none. */
export function companySql(ctx: Pick<Ctx, 'member'>, alias: string): SQL | null {
  if (ctx.member.projectIds !== null) return null
  const ids = ctx.member.entityIds
  if (ids === null) return sql``
  if (ids.length === 0) return null
  return sql`and ${sql.raw(alias)}.entity_id in (${sql.join(
    ids.map((i) => sql`${i}::uuid`),
    sql`, `,
  )})`
}

/** Whether the member reaches the company. */
export function reaches(ctx: Pick<Ctx, 'member'>, entityId: string): boolean {
  if (ctx.member.projectIds !== null) return false
  return ctx.member.entityIds === null || ctx.member.entityIds.includes(entityId)
}

export type StatementAccount = {
  id: string
  entityId: string
  companyName: string
  currency: Currency
  kind: 'bank' | 'gateway'
  archived: boolean
  label: string
  mapping: SavedStatementMapping | null
}

type RawAccount = {
  id: string
  entity_id: string
  company_name: string
  currency: Currency
  kind: 'bank' | 'gateway'
  archived: boolean
  bank_name: string
  account_name: string
  account_number: string | null
  statement_mapping: SavedStatementMapping | null
}

/** A bank account in the member's companies (NOT_FOUND otherwise); `lock` takes it KEY SHARE. */
export async function accountInScope(
  tx: DbOrTx,
  ctx: Ctx,
  id: string,
  options: { lock?: boolean } = {},
): Promise<StatementAccount> {
  const scope = companySql(ctx, 'a')
  if (scope === null) throw notFound()
  const r = await tx.execute<RawAccount>(sql`
    select a.id, a.entity_id, e.name as company_name, a.currency, a.kind::text as kind,
      (a.archived_at is not null) as archived, a.bank_name, a.account_name, a.account_number,
      a.statement_mapping
    from collection_accounts a
    join entities e on e.organization_id = a.organization_id and e.id = a.entity_id
    where a.organization_id = ${ctx.organizationId} and a.id = ${id} ${scope}
    ${options.lock ? sql`for key share of a` : sql``}`)
  const a = r.rows[0]
  if (!a) throw notFound()
  return {
    id: a.id,
    entityId: a.entity_id,
    companyName: a.company_name,
    currency: a.currency,
    kind: a.kind,
    archived: a.archived,
    label: collectionAccountLabel({
      kind: a.kind,
      bankName: a.bank_name,
      accountName: a.account_name,
      accountNumber: a.account_number,
    }),
    mapping: a.statement_mapping,
  }
}

/** Statements go into a live bank account: never a gateway, never an archived one. */
export function assertImportable(a: StatementAccount): void {
  if (a.kind !== 'bank') throw conflict('account_not_bank', STATEMENT_MESSAGES.account_not_bank)
  if (a.archived) throw conflict('account_archived', STATEMENT_MESSAGES.account_archived)
}

/** The statement job, in the member's companies (NOT_FOUND otherwise). */
export async function loadStatementJob(
  tx: DbOrTx,
  ctx: Ctx,
  jobId: string,
  options: { lock?: boolean } = {},
): Promise<ImportJob> {
  const job = await loadJob(tx, ctx, KIND, jobId, options)
  if (!job.entityId || !job.collectionAccountId || !reaches(ctx, job.entityId)) throw notFound()
  return job
}

/** The caller's own staged statement job (someone else's is NOT_FOUND, decision 0033). */
export async function ownStaged(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member' | 'user'>,
  jobId: string,
): Promise<ImportJob & { collectionAccountId: string; entityId: string }> {
  const job = await loadStatementJob(tx, ctx, jobId, { lock: true })
  assertOwnStaged(job, ctx)
  return job as ImportJob & { collectionAccountId: string; entityId: string }
}

/**
 * One import (or Check again) on a bank account at a time: overlapping files never double and
 * the counts are right (plan §2 rule 1).
 */
export async function lockAccountStatements(
  tx: DbOrTx,
  organizationId: string,
  accountId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`bank-statement:${organizationId}:${accountId}`}::text, 0))`,
  )
}

/** What a staged statement job holds in `mapping`. */
export type JobMapping = {
  columns: Record<string, string>
  headings: Record<string, string>
  style: SavedStatementMapping['style']
}
