import { type LedgerEvent, type LedgerSource, OPENING_SOURCES } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { journalEntries, journalLines, postingLinks } from '@/db/schema'
import { nextEntityNumber } from '@/lib/counters'
import { booksClosedError, closedFor, companyLockKey, readBooks } from './books'
import type { LedgerActor } from './chart-setup'
import { type DraftLine, signedAmount } from './lines'
import { readLink } from './links'
import { resolveAccounts } from './roles'
import { receiptSource } from './sources/receipt'
import { refundDueSource } from './sources/refund-due'
import { refundPaymentSource } from './sources/refund-payment'
import type { Built, LedgerKey, LedgerSourceDef } from './sources/types'

// Posting (Finance slice 2 plan §4–§5, decisions 0056, 0057 and 0065). Always inside the source's
// own transaction, after its rows are written, so a failed posting rolls the source back with it.
//   1. The source's company, with two advisory locks: the company's, shared (slice 3's catch-up
//      takes it exclusively, so it never runs beside a live posting), and the key's, exclusive,
//      so two connections posting one key queue and the second finds the first's link.
//   2. The books row FOR SHARE. Not started: return, having written nothing.
//   3. A link for the key: return `already` (a repeat burns no JE number).
//   4. Build the lines, map roles to accounts, refuse a closed date as the person would see it,
//      take the company's next number, and write the entry, its lines and the link.
// The database checks everything again at commit (0090).

export type PostCtx = LedgerActor
export type PostResult =
  | { outcome: 'posted'; entryId: string; number: number }
  | { outcome: 'covered' | 'empty' | 'already' | 'not_started' }

const SOURCES: Partial<Record<LedgerSource, LedgerSourceDef>> = {
  receipt: receiptSource,
  refund: refundDueSource,
  refund_payment: refundPaymentSource,
}

/** A reversal's key is one record either way: mirrored or posted fresh. */
const SAME_KEY: Partial<Record<LedgerEvent, readonly LedgerEvent[]>> = {
  reversed: ['reversed', 'reversed_covered'],
  reversed_covered: ['reversed', 'reversed_covered'],
}

async function lockCompany(
  tx: DbOrTx,
  organizationId: string,
  table: string,
  key: LedgerKey,
): Promise<string> {
  const keyText = `ledger-key:${organizationId}:${key.source}:${key.id}`
  const result = await tx.execute<{ entity_id: string }>(sql`
    select s.entity_id,
      pg_advisory_xact_lock_shared(${companyLockKey(sql`s.organization_id`, sql`s.entity_id`)}),
      pg_advisory_xact_lock(hashtextextended(${keyText}::text, 0))
    from ${sql.identifier(table)} s
    where s.organization_id = ${organizationId} and s.id = ${key.id}
  `)
  const row = result.rows[0]
  if (!row) throw new Error(`ledger: no ${key.source} ${key.id} in this organization`)
  return row.entity_id
}

type Entry = Extract<Built, { kind: 'entry' }>

async function write(
  tx: DbOrTx,
  ctx: PostCtx,
  entityId: string,
  key: LedgerKey,
  built: Entry,
  accounts: readonly string[],
) {
  const { organizationId } = ctx
  const number = await nextEntityNumber(tx, organizationId, entityId, 'journal_entry')
  const [entry] = await tx
    .insert(journalEntries)
    .values({
      organizationId,
      entityId,
      number,
      entryDate: built.entryDate,
      sourceType: key.source,
      sourceId: key.id,
      event: built.event,
      description: built.description,
      reversesEntryId: built.reversesEntryId,
      reason: built.reason,
      postedByUserId: ctx.userId,
      approvalRequestId: built.approvalRequestId,
      lineCount: built.lines.length,
    })
    .returning({ id: journalEntries.id })
  if (!entry) throw new Error('journal entry insert returned nothing')
  await tx.insert(journalLines).values(
    built.lines.map((l: DraftLine, i) => ({
      organizationId,
      entityId,
      entryId: entry.id,
      entryDate: built.entryDate,
      position: i + 1,
      accountId: accounts[i] ?? '',
      debit: l.side === 'debit' ? l.ngn : '0',
      credit: l.side === 'credit' ? l.ngn : '0',
      currency: l.currency,
      currencyAmount: signedAmount(l),
      fxRate: l.fx?.rate ?? null,
      fxRateSource: l.fx?.source ?? null,
      fxRateDate: l.fx?.date ?? null,
      ...l.dims,
      memo: l.memo ?? null,
    })),
  )
  await tx.insert(postingLinks).values({
    organizationId,
    entityId,
    sourceType: key.source,
    sourceId: key.id,
    event: built.event,
    outcome: 'posted',
    entryId: entry.id,
  })
  return { entryId: entry.id, number }
}

/** Posts one key in the source's transaction. See the steps above. */
export async function post(tx: DbOrTx, ctx: PostCtx, key: LedgerKey): Promise<PostResult> {
  const source = SOURCES[key.source]
  if (!source) throw new Error(`ledger: ${key.source} doesn't post yet`)
  const { organizationId } = ctx
  const entityId = await lockCompany(tx, organizationId, source.table, key)
  const books = await readBooks(tx, organizationId, entityId)
  if (!books?.startedAt) return { outcome: 'not_started' }
  const events = SAME_KEY[key.event] ?? [key.event]
  if (await readLink(tx, organizationId, key.source, key.id, events)) return { outcome: 'already' }
  const built = await source.build(tx, organizationId, key)
  if (built.kind === 'empty') {
    await tx.insert(postingLinks).values({
      organizationId,
      entityId,
      sourceType: key.source,
      sourceId: key.id,
      event: built.event,
      outcome: 'empty',
    })
    return { outcome: 'empty' }
  }
  const opening = (OPENING_SOURCES as readonly LedgerSource[]).includes(key.source)
  const closed = closedFor(books, built.entryDate, opening)
  if (closed) throw booksClosedError(books, closed)
  const accounts = await resolveAccounts(tx, ctx, built.lines)
  return { outcome: 'posted', ...(await write(tx, ctx, entityId, key, built, accounts)) }
}
