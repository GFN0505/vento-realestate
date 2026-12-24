import { lagosTodayIso, sumMoney } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { type Books, firstOpenDay, movedWords } from '../books'
import { type DraftLine, line, mirror, present } from '../lines'
import { entryLines, readLink } from '../links'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// Goods received (Finance slice 2 plan §2; decisions 0045 and 0063): `received` debits property
// under development: construction (1420) per phase with what was accepted, at the PO line's rate
// (each receipt line's stored `value`), and credits goods received not billed (2120) with the
// total, both naming the vendor and the project. Always NGN (goods_receipts_currency_ngn).
// Goods received never wait and are never refused: a delivery dated in a locked month, or on or
// before the books' start (one saved offline that synced after the openings were sent, owner
// Q4), posts on the first open day, and its description and lines say why. A delivery with
// nothing accepted writes an `empty` link. `reversed` mirrors the received entry, dated the
// Lagos day of `reversed_at` (or the first open day after it); one whose delivery was covered by
// the opening balances posts fresh as `reversed_covered`. One the catch-up hasn't reached yet has
// its `received` posted first (post.ts, slice 3), so it mirrors.

export type GrnFacts = {
  id: string
  reference: string
  projectId: string
  vendorId: string
  receivedOn: string
  reversedAt: Date | null
  reversedReason: string | null
}

/** What was accepted per phase, in PO line order. */
export type PhaseValue = { phaseId: string; value: string }

type Row = {
  id: string
  reference: string
  project_id: string
  vendor_id: string
  received_on: string
  reversed_at: string | Date | null
  reversed_reason: string | null
}

async function facts(tx: DbOrTx, organizationId: string, id: string): Promise<GrnFacts> {
  const result = await tx.execute<Row>(sql`
    select id, reference, project_id, vendor_id, received_on::text as received_on, reversed_at,
      reversed_reason
    from goods_receipts where organization_id = ${organizationId} and id = ${id}
  `)
  const r = result.rows[0]
  if (!r) throw new Error('ledger: no such goods receipt')
  return {
    id: r.id,
    reference: r.reference,
    projectId: r.project_id,
    vendorId: r.vendor_id,
    receivedOn: r.received_on,
    reversedAt: r.reversed_at ? new Date(r.reversed_at) : null,
    reversedReason: r.reversed_reason,
  }
}

async function phaseValues(
  tx: DbOrTx,
  organizationId: string,
  receiptId: string,
): Promise<PhaseValue[]> {
  const result = await tx.execute<{ phase_id: string; value: string }>(sql`
    select pl.phase_id, sum(gl.value)::text as value
    from goods_receipt_lines gl
    join purchase_order_lines pl
      on pl.organization_id = gl.organization_id and pl.id = gl.purchase_order_line_id
    where gl.organization_id = ${organizationId} and gl.receipt_id = ${receiptId}
    group by pl.phase_id
    having sum(gl.value) > 0
    order by min(pl.position), pl.phase_id
  `)
  return result.rows.map((r) => ({ phaseId: r.phase_id, value: r.value }))
}

/**
 * Pure: Dr 1420 [project, phase, vendor] per phase; Cr 2120 [vendor, project] the total. No
 * line for a phase worth nothing; no lines at all when nothing was accepted.
 */
export function receivedLines(
  g: Pick<GrnFacts, 'projectId' | 'vendorId'>,
  phases: readonly PhaseValue[],
  memo: string | null = null,
): DraftLine[] {
  const debits = phases.map((p) =>
    line({ role: 'wip_construction' }, 'debit', 'NGN', p.value, null, {
      projectId: g.projectId,
      phaseId: p.phaseId,
      contactId: g.vendorId,
    }),
  )
  const kept = present(debits)
  if (kept.length === 0) return []
  const total = sumMoney(kept.map((l) => l.ngn))
  const credit = line({ role: 'grni' }, 'credit', 'NGN', total, null, {
    projectId: g.projectId,
    contactId: g.vendorId,
  })
  return present([...kept, credit]).map((l) => (memo ? { ...l, memo } : l))
}

/** Pure: the received lines the other way round, for a delivery with no entry to mirror. */
export function coveredGrnReversalLines(
  g: Pick<GrnFacts, 'projectId' | 'vendorId'>,
  phases: readonly PhaseValue[],
  memo: string | null = null,
): DraftLine[] {
  return receivedLines(g, phases, memo).map((l) => ({
    ...l,
    side: l.side === 'debit' ? 'credit' : 'debit',
  }))
}

const described = (head: string, moved: string | null) => (moved ? `${head} · ${moved}` : head)

async function build(
  tx: DbOrTx,
  organizationId: string,
  key: LedgerKey,
  books: Books,
): Promise<Built> {
  const g = await facts(tx, organizationId, key.id)
  if (key.event === 'received') {
    const entryDate = firstOpenDay(books, g.receivedOn)
    const moved = movedWords(books, g.receivedOn, entryDate)
    const lines = receivedLines(g, await phaseValues(tx, organizationId, g.id), moved)
    if (lines.length === 0) return { kind: 'empty', event: 'received' }
    const description = described(`Goods received ${g.reference}`, moved)
    return { kind: 'entry', event: 'received', entryDate, description, ...fresh, lines }
  }
  if (key.event !== 'reversed' && key.event !== 'reversed_covered') {
    throw new Error(`ledger: goods received don't post ${key.event}`)
  }
  if (!g.reversedAt) throw new Error('ledger: the goods receipt is not reversed')
  const original = await readLink(tx, organizationId, 'grn', g.id, ['received'])
  if (original?.outcome === 'empty') return { kind: 'empty', event: 'reversed' }
  const day = lagosTodayIso(g.reversedAt)
  const entryDate = firstOpenDay(books, day)
  const moved = movedWords(books, day, entryDate)
  const common = {
    kind: 'entry' as const,
    entryDate,
    description: described(`Reversal of goods received ${g.reference}`, moved),
    reason: g.reversedReason,
    approvalRequestId: null,
  }
  if (original?.outcome === 'posted' && original.entryId) {
    const lines = mirror(await entryLines(tx, organizationId, original.entryId))
    return { ...common, event: 'reversed', reversesEntryId: original.entryId, lines }
  }
  const lines = coveredGrnReversalLines(g, await phaseValues(tx, organizationId, g.id), moved)
  if (lines.length === 0) return { kind: 'empty', event: 'reversed' }
  return { ...common, event: 'reversed_covered', reversesEntryId: null, lines }
}

export const grnSource: LedgerSourceDef = { table: 'goods_receipts', build }
