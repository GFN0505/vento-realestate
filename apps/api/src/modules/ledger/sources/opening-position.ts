import { journalRef, subscriptionRef, undoneCoveredDescription } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { Books } from '../books'
import { balancingLine, type DraftLine, line, mirror, present, type StoredLine } from '../lines'
import { entryLines, readLink } from '../links'
import { type ReceiptSplit, receiptSplit } from '../split'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// Opening positions (Finance slice 2 plan §2; decisions 0048, 0057 and 0066): a sale brought in
// by a sales register import after the company's books started was paid before Vento Real
// Estate, so its money held comes into the books against opening balance equity, dated the
// start like every opening entry. `imported` credits buyer money held (2200) and buyer charges
// held (2210) by the split, at the opening's own rate (the sale's), and debits 3200 with the
// naira of those lines. `undone` mirrors it, posted by the import's Undo before it deletes the
// sale and the opening (owner Q1): journal lines name the sale and buyer without a foreign key.
// Openings imported before the books started post nothing (`post` returns `not_started`): their
// paid to date is inside the opening balances (covered on approval), so their Undo after the
// start posts a fresh `undone_covered` entry instead (slice 3 owner Q2): Dr 2200 and 2210 [sale]
// back to Cr 3200 [project], built from the opening's split, dated the start, reversing nothing.

export type OpeningFacts = {
  id: string
  subscriptionId: string
  subscriptionNo: number
  contactId: string
  projectId: string
}

type Row = {
  id: string
  entity_id: string
  subscription_id: string
  subscription_no: number
  contact_id: string
  project_id: string
}

/** The openings' facts by receipt id, with each one's company. */
export async function openingFacts(
  tx: DbOrTx,
  organizationId: string,
  ids: readonly string[],
): Promise<Map<string, OpeningFacts & { entityId: string }>> {
  if (ids.length === 0) return new Map()
  const list = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const result = await tx.execute<Row>(sql`
    select r.id, r.entity_id, r.subscription_id, s.number as subscription_no, r.contact_id,
      s.project_id
    from receipts r
    join subscriptions s on s.organization_id = r.organization_id and s.id = r.subscription_id
    where r.organization_id = ${organizationId} and r.id in (${list}) and r.kind = 'opening'
  `)
  return new Map(
    result.rows.map((r) => [
      r.id,
      {
        id: r.id,
        entityId: r.entity_id,
        subscriptionId: r.subscription_id,
        subscriptionNo: r.subscription_no,
        contactId: r.contact_id,
        projectId: r.project_id,
      },
    ]),
  )
}

async function facts(
  tx: DbOrTx,
  organizationId: string,
  id: string,
): Promise<OpeningFacts & { entityId: string }> {
  const o = (await openingFacts(tx, organizationId, [id])).get(id)
  if (!o) throw new Error('ledger: no such opening position')
  return o
}

/** Pure: Cr 2200 held and 2210 charges [sale, buyer, project] at the opening's rate; Dr 3200. */
export function openingLines(o: OpeningFacts, split: ReceiptSplit): DraftLine[] {
  const sale = { projectId: o.projectId, subscriptionId: o.subscriptionId, contactId: o.contactId }
  const credits = present([
    line({ role: 'contract_liability' }, 'credit', split.currency, split.held, split.fx, sale),
    line({ role: 'buyer_charges_held' }, 'credit', split.currency, split.charges, split.fx, sale),
  ])
  const equity = balancingLine(
    { role: 'opening_balance_equity' },
    credits,
    { projectId: o.projectId },
    'Paid before Vento Real Estate',
  )
  return present([equity, ...credits])
}

type Entry = Extract<Built, { kind: 'entry' }>

/** Pure: the `imported` entry, dated the start. */
export function importedEntry(o: OpeningFacts, split: ReceiptSplit, start: string): Entry {
  return {
    kind: 'entry',
    event: 'imported',
    entryDate: start,
    description: `Opening position ${subscriptionRef(o.subscriptionNo)} (sales register import)`,
    ...fresh,
    lines: openingLines(o, split),
  }
}

/**
 * Pure: an opening the opening balances counted, undone (slice 3 owner Q2): what `imported` would
 * have posted, sides swapped (Dr 2200 and 2210 by the split, Cr 3200), dated the start. A fresh
 * entry, not a mirror: the money it takes out is inside the opening entry.
 */
/** "JE-0001": the company's first opening entry, which holds every covered opening. */
export async function openingEntryRef(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
): Promise<string | null> {
  const result = await tx.execute<{ number: number }>(sql`
    select e.number from opening_balances o
    join journal_entries e on e.organization_id = o.organization_id and e.id = o.entry_id
    where o.organization_id = ${organizationId} and o.entity_id = ${entityId} and o.round = 1
  `)
  const n = result.rows[0]?.number
  return n === undefined ? null : journalRef(n)
}

export function undoneCoveredEntry(
  o: OpeningFacts,
  split: ReceiptSplit,
  start: string,
  openingRef: string | null,
): Entry {
  const swapped = openingLines(o, split).map((l) => ({
    ...l,
    side: l.side === 'debit' ? ('credit' as const) : ('debit' as const),
  }))
  return {
    kind: 'entry',
    event: 'undone_covered',
    entryDate: start,
    description: `Undo of opening position ${subscriptionRef(o.subscriptionNo)}: ${undoneCoveredDescription(openingRef)}`,
    reversesEntryId: null,
    reason: 'Sales register import undone',
    approvalRequestId: null,
    // Buyer money first, as the plan reads: Dr 2200 / 2210, then Cr 3200.
    lines: [
      ...swapped.filter((l) => l.side === 'debit'),
      ...swapped.filter((l) => l.side === 'credit'),
    ],
  }
}

/** An opening with no `imported` link once the books have started: cover.ts gives every one. */
export function noImportedLink(o: OpeningFacts): Error {
  return new Error(`ledger: opening of ${subscriptionRef(o.subscriptionNo)} has no imported link`)
}

/** Pure: the `undone` mirror of the imported entry, dated the start. */
export function undoneEntry(
  o: OpeningFacts,
  imported: { entryId: string; lines: readonly StoredLine[] },
  start: string,
): Entry {
  return {
    kind: 'entry',
    event: 'undone',
    entryDate: start,
    description: `Undo of opening position ${subscriptionRef(o.subscriptionNo)} (sales register import undone)`,
    reversesEntryId: imported.entryId,
    reason: 'Sales register import undone',
    approvalRequestId: null,
    lines: mirror(imported.lines),
  }
}

async function build(
  tx: DbOrTx,
  organizationId: string,
  key: LedgerKey,
  books: Books,
): Promise<Built> {
  const o = await facts(tx, organizationId, key.id)
  const start = books.ledgerStartOn
  if (!start) throw new Error('ledger: started books have a start date')
  if (key.event === 'imported') {
    return importedEntry(o, await receiptSplit(tx, organizationId, o.id), start)
  }
  if (key.event !== 'undone') throw new Error(`ledger: an opening doesn't post ${key.event}`)
  const original = await readLink(tx, organizationId, 'opening_position', o.id, ['imported'])
  if (original?.outcome === 'covered') {
    const ref = await openingEntryRef(tx, organizationId, o.entityId)
    return undoneCoveredEntry(o, await receiptSplit(tx, organizationId, o.id), start, ref)
  }
  if (original?.outcome !== 'posted' || !original.entryId) throw noImportedLink(o)
  const lines = await entryLines(tx, organizationId, original.entryId)
  return undoneEntry(o, { entryId: original.entryId, lines }, start)
}

export const openingPositionSource: LedgerSourceDef = { table: 'receipts', build }
