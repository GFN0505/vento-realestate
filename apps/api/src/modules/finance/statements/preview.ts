import { balancesOf, Decimal, type StatementPreview, toMoneyString } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { conflict } from '@/lib/errors'
import { type ImportJob, receivedRows, touchJob } from '@/modules/imports/import-jobs'
import { accountInScope, ownStaged } from './access'
import { type ReadJob, type ReadLine, readJob } from './check'

// The preview (Finance slice 14 plan §2 rules 3–4, §7 "Import"): the caller's own staged
// statement read again, with what's already stored on the account (the dedupe probe, one indexed
// read on the line key), the period, the balances and the continuity warning.

type Ctx = ServiceContext

/** Every row the browser said it would send has arrived. */
export function assertAllArrived(received: number, job: Pick<ImportJob, 'rowCount'>): void {
  if (received < job.rowCount) {
    throw conflict(
      'rows_missing',
      `${job.rowCount - received} rows haven't arrived yet. Wait a moment and try again.`,
    )
  }
}

/**
 * The keys already stored on the account, as `key:occurrence`, and the latest statement they're
 * on (Preview's **Open statement** when the whole file is in already).
 */
export async function storedKeys(
  tx: DbOrTx,
  organizationId: string,
  accountId: string,
  lines: readonly ReadLine[],
): Promise<Set<string> & { statementId?: string }> {
  if (lines.length === 0) return new Set()
  const keys = `{${lines.map((l) => l.lineKey).join(',')}}`
  const occ = `{${lines.map((l) => l.occurrence).join(',')}}`
  const r = await tx.execute<{ k: string; statement_id: string }>(sql`
    select l.line_key || ':' || l.occurrence as k, l.statement_id
    from unnest(${keys}::text[], ${occ}::smallint[]) as f(line_key, occurrence)
    join bank_statement_lines l on l.organization_id = ${organizationId}
      and l.collection_account_id = ${accountId}
      and l.line_key = f.line_key and l.occurrence = f.occurrence
    order by l.line_on desc, l.id desc`)
  const found: Set<string> & { statementId?: string } = new Set(r.rows.map((x) => x.k))
  found.statementId = r.rows[0]?.statement_id
  return found
}

/**
 * The account's statement just before a day: the latest ending on or before it (its closing
 * and last day). A file's new lines are compared with it, never with a later statement, so a
 * backfilled older month isn't measured against a newer one. Read for an imported statement
 * (`exceptId`), only those imported before it count: one imported later the same day is its
 * successor, not its predecessor.
 */
export async function statementBefore(
  tx: DbOrTx,
  organizationId: string,
  accountId: string,
  day: string,
  exceptId: string | null = null,
): Promise<{ closing: string; periodTo: string } | null> {
  const r = await tx.execute<{ closing: string; period_to: string }>(sql`
    select closing_balance::text as closing, period_to::text as period_to from bank_statements
    where organization_id = ${organizationId} and collection_account_id = ${accountId}
      and period_to <= ${day}::date
      ${
        exceptId
          ? sql`and id <> ${exceptId} and (created_at, id) < (select b.created_at, b.id
              from bank_statements b where b.organization_id = ${organizationId}
                and b.id = ${exceptId})`
          : sql``
      }
    order by period_to desc, created_at desc, id desc limit 1`)
  const s = r.rows[0]
  return s ? { closing: s.closing, periodTo: s.period_to } : null
}

const sum = (lines: readonly ReadLine[]) =>
  toMoneyString(lines.reduce((t, l) => t.plus(l.amount), new Decimal(0)))

export function continuityOf(
  opening: string | null,
  last: { closing: string; periodTo: string } | null,
): StatementPreview['continuity'] {
  if (opening === null || !last) return null
  if (new Decimal(opening).eq(last.closing)) return null
  return { lastClosing: last.closing, lastPeriodTo: last.periodTo, opening }
}

/**
 * The lines not yet on the account, their days and the balance before the first of them (the
 * statement's opening: an overlap with the last statement is already stored, so it doesn't count).
 */
export function freshOf(read: ReadJob, stored: ReadonlySet<string>) {
  const fresh = read.lines.filter((l) => !stored.has(`${l.lineKey}:${l.occurrence}`))
  const days = (fresh.length ? fresh : read.lines).map((l) => l.lineOn).sort()
  const opening =
    read.balances && fresh.length ? (balancesOf(fresh, read.order)?.opening ?? null) : null
  return { fresh, from: days[0] ?? null, to: days.at(-1) ?? null, opening }
}

export async function previewOf(
  tx: DbOrTx,
  ctx: Ctx,
  job: ImportJob & { collectionAccountId: string },
  read: ReadJob,
): Promise<StatementPreview> {
  const account = await accountInScope(tx, ctx, job.collectionAccountId)
  const stored = await storedKeys(tx, ctx.organizationId, account.id, read.lines)
  const { fresh, from, to, opening } = freshOf(read, stored)
  // What Import adds: a file overlapping the last statement counts only its new lines.
  const credits = fresh.filter((l) => l.direction === 'credit')
  const debits = fresh.filter((l) => l.direction === 'debit')
  return {
    lines: fresh.length,
    alreadyImported: read.lines.length - fresh.length,
    alreadyIn: fresh.length === 0 ? (stored.statementId ?? null) : null,
    leftOut: read.leftOut,
    needsFix: read.problems.slice(0, 200),
    blocking: read.blocking,
    periodFrom: from,
    periodTo: to,
    closingBalance: read.balances?.closing ?? null,
    openingBalance: opening,
    continuity:
      from === null
        ? null
        : continuityOf(opening, await statementBefore(tx, ctx.organizationId, account.id, from)),
    // The new lines' totals, the person's own check on a swapped mapping (plan §12).
    credits: { count: credits.length, total: sum(credits) },
    debits: { count: debits.length, total: sum(debits) },
    received: await receivedRows(tx, job),
    rowCount: job.rowCount,
    account: {
      id: account.id,
      label: account.label,
      currency: account.currency,
      companyName: account.companyName,
    },
  }
}

/** Preview (finance.create): the caller's own staged statement, read again. */
export async function previewStatement(
  ctx: Ctx,
  input: { jobId: string },
  today: string,
  now: Date = new Date(),
): Promise<StatementPreview> {
  return ctx.db.transaction(async (tx) => {
    const job = await ownStaged(tx, ctx, input.jobId)
    assertAllArrived(await receivedRows(tx, job), job)
    const read = await readJob(tx, job, today)
    await touchJob(tx, job, now)
    return previewOf(tx, ctx, job, read)
  })
}
