import { openingPositionsLockedMessage } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { conflict } from '@/lib/errors'
import { booksClosedError, closedFor, holdBooks, readBooks } from './books'
import { entriesLines, readLinks } from './links'
import type { PostCtx } from './post'
import { resolveAccounts } from './roles'
import {
  importedEntry,
  noImportedLink,
  openingEntryRef,
  openingFacts,
  undoneCoveredEntry,
  undoneEntry,
} from './sources/opening-position'
import { receiptSplits } from './split'
import { type ToWrite, writeEntries } from './write'

// A register import's openings in one go (PR 3 review #2): the same entries `post` makes one key
// at a time (sources/opening-position.ts, the same pure builders), but read and written in bulk,
// so a 2,000-sale import or its Undo costs a handful of statements, not 20,000. One facts query,
// one split read, one link check, one counter bump of N, and chunked inserts of the entries,
// lines and links. No per-key advisory lock: the openings are the import's own rows, written in
// this transaction (or, for Undo, under its FOR UPDATE on their sales), so no other live posting
// can reach their keys, and the key's unique index is the backstop. The company lock is taken as
// everywhere (shared; slice 3's catch-up takes it exclusively).

export type OpeningsPosted = { outcome: 'posted' | 'not_started'; count: number }

/**
 * Posts `imported` (or `undone`) for each opening receipt id, in the order given, in the
 * openings' one company. Keys already posted are skipped (an undo under either of its events).
 * An undo of an opening the opening balances counted (`covered`) posts `undone_covered` (owner
 * Q2). CONFLICT `books_locked` when the start is locked.
 */
export async function postOpenings(
  tx: DbOrTx,
  ctx: PostCtx,
  event: 'imported' | 'undone',
  receiptIds: readonly string[],
): Promise<OpeningsPosted> {
  if (receiptIds.length === 0) return { outcome: 'posted', count: 0 }
  const { organizationId } = ctx
  const facts = await openingFacts(tx, organizationId, receiptIds)
  const companies = new Set([...facts.values()].map((f) => f.entityId))
  const [entityId, ...others] = [...companies]
  if (!entityId || others.length > 0 || facts.size !== new Set(receiptIds).size) {
    throw new Error('ledger: openings must be this organization’s, in one company')
  }
  await holdBooks(tx, organizationId, entityId)
  const books = await readBooks(tx, organizationId, entityId)
  if (!books?.startedAt) return { outcome: 'not_started', count: 0 }
  const start = books.ledgerStartOn
  if (!start) throw new Error('ledger: started books have a start date')
  const done = await readLinks(tx, organizationId, 'opening_position', receiptIds, event)
  // An undo is one key whether it mirrored or posted fresh (post.ts SAME_KEY).
  const doneFresh = await readLinks(
    tx,
    organizationId,
    'opening_position',
    event === 'undone' ? receiptIds : [],
    'undone_covered',
  )
  const todo = receiptIds.filter((id) => !done.has(id) && !doneFresh.has(id))
  if (todo.length === 0) return { outcome: 'posted', count: 0 }
  const closed = closedFor(books, start, true)
  // Dated the start, which is never a month a person can reopen: name the first that can be.
  if (closed === 'books_locked' && books.lockedThrough) {
    throw conflict(
      'books_locked',
      openingPositionsLockedMessage(books.companyName, books.lockedThrough, start),
    )
  }
  if (closed) throw booksClosedError(books, closed, start)
  const built = await buildAll(tx, organizationId, event, todo, facts, start)
  const accounts = await resolveAccounts(
    tx,
    ctx,
    built.flatMap((b) => b.lines),
  )
  let at = 0
  const items: ToWrite[] = built.map((b, n) => {
    const mine = accounts.slice(at, at + b.lines.length)
    at += b.lines.length
    return {
      key: { source: 'opening_position', id: todo[n] ?? '', event },
      built: b,
      accounts: mine,
    }
  })
  await writeEntries(tx, ctx, entityId, items)
  return { outcome: 'posted', count: items.length }
}

async function buildAll(
  tx: DbOrTx,
  organizationId: string,
  event: 'imported' | 'undone',
  ids: readonly string[],
  facts: Awaited<ReturnType<typeof openingFacts>>,
  start: string,
) {
  const factOf = (id: string) => {
    const f = facts.get(id)
    if (!f) throw new Error('ledger: no such opening position')
    return f
  }
  if (event === 'imported') {
    const splits = await receiptSplits(tx, organizationId, ids)
    return ids.map((id) => {
      const split = splits.get(id)
      if (!split) throw new Error('ledger: no split for an opening')
      return importedEntry(factOf(id), split, start)
    })
  }
  const imported = await readLinks(tx, organizationId, 'opening_position', ids, 'imported')
  const covered = ids.filter((id) => imported.get(id)?.outcome === 'covered')
  const splits = await receiptSplits(tx, organizationId, covered)
  const entityId = facts.get(ids[0] ?? '')?.entityId
  const ref =
    covered.length > 0 && entityId ? await openingEntryRef(tx, organizationId, entityId) : null
  const entryIds = ids.flatMap((id) => {
    const link = imported.get(id)
    if (link?.outcome === 'covered') return []
    if (link?.outcome !== 'posted' || !link.entryId) throw noImportedLink(factOf(id))
    return [link.entryId]
  })
  const lines = await entriesLines(tx, organizationId, entryIds)
  return ids.map((id) => {
    const link = imported.get(id)
    if (link?.outcome === 'covered') {
      const split = splits.get(id)
      if (!split) throw new Error('ledger: no split for an opening')
      return undoneCoveredEntry(factOf(id), split, start, ref)
    }
    const entryId = link?.entryId ?? ''
    return undoneEntry(factOf(id), { entryId, lines: lines.get(entryId) ?? [] }, start)
  })
}
