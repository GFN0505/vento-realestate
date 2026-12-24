import { eachChunk, inChunks } from '@/db/bulk'
import type { DbOrTx } from '@/db/client'
import { journalEntries, journalLines, postingLinks } from '@/db/schema'
import { nextEntityNumbers } from '@/lib/counters'
import type { LedgerActor } from './chart-setup'
import { type DraftLine, signedAmount } from './lines'
import type { Built, LedgerKey } from './sources/types'

// Writing posted entries (Finance slice 2 plan §4): one company's next numbers in one counter
// bump, then the entries, their lines and their links, each as multi-row inserts in chunks under
// Postgres' bind limit. One entry (a live posting) or 2,000 (a register import's openings) take
// the same path. The deferred guards check every entry at commit (0090).

export type Entry = Extract<Built, { kind: 'entry' }>
export type ToWrite = { key: LedgerKey; built: Entry; accounts: readonly string[] }

const lineRow = (
  ctx: LedgerActor,
  entityId: string,
  entryId: string,
  item: ToWrite,
  l: DraftLine,
  i: number,
) => ({
  organizationId: ctx.organizationId,
  entityId,
  entryId,
  entryDate: item.built.entryDate,
  position: i + 1,
  accountId: item.accounts[i] ?? '',
  debit: l.side === 'debit' ? l.ngn : '0',
  credit: l.side === 'credit' ? l.ngn : '0',
  currency: l.currency,
  currencyAmount: signedAmount(l),
  fxRate: l.fx?.rate ?? null,
  fxRateSource: l.fx?.source ?? null,
  fxRateDate: l.fx?.date ?? null,
  projectId: l.dims.projectId ?? null,
  phaseId: l.dims.phaseId ?? null,
  subscriptionId: l.dims.subscriptionId ?? null,
  contactId: l.dims.contactId ?? null,
  counterpartyEntityId: l.dims.counterpartyEntityId ?? null,
  collectionAccountId: l.dims.collectionAccountId ?? null,
  memo: l.memo ?? null,
})

/** Writes `items` in order (JE numbers follow it) in one company; returns each id and number. */
export async function writeEntries(
  tx: DbOrTx,
  ctx: LedgerActor,
  entityId: string,
  items: readonly ToWrite[],
): Promise<{ entryId: string; number: number }[]> {
  if (items.length === 0) return []
  const { organizationId } = ctx
  const first = await nextEntityNumbers(tx, organizationId, entityId, 'journal_entry', items.length)
  const headers = items.map(({ key, built }, i) => ({
    organizationId,
    entityId,
    number: first + i,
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
  }))
  const made = await inChunks(headers, (chunk) =>
    tx
      .insert(journalEntries)
      .values(chunk)
      .returning({ id: journalEntries.id, number: journalEntries.number }),
  )
  const byNumber = new Map(made.map((m) => [m.number, m.id]))
  const ids = items.map((_, i) => {
    const id = byNumber.get(first + i)
    if (!id) throw new Error('journal entry insert returned nothing')
    return id
  })
  const lines = items.flatMap((item, n) =>
    item.built.lines.map((l, i) => lineRow(ctx, entityId, ids[n] ?? '', item, l, i)),
  )
  await eachChunk(lines, (chunk) => tx.insert(journalLines).values(chunk))
  const links = items.map(({ key, built }, n) => ({
    organizationId,
    entityId,
    sourceType: key.source,
    sourceId: key.id,
    event: built.event,
    outcome: 'posted' as const,
    entryId: ids[n] ?? '',
  }))
  await eachChunk(links, (chunk) => tx.insert(postingLinks).values(chunk))
  return ids.map((entryId, n) => ({ entryId, number: first + n }))
}
