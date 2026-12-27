import { randomUUID } from 'node:crypto'
import { Decimal, WORKED_OUT_ROLES } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { Books } from '../books'
import { ensureLedgerReady } from '../chart-setup'
import { balancingLine, type DraftLine, present } from '../lines'
import { resolveAccounts } from '../roles'
import { grnSource } from '../sources/grn'
import { openingPositionSource } from '../sources/opening-position'
import { receiptSource } from '../sources/receipt'
import { refundDueSource } from '../sources/refund-due'
import { refundPaymentSource } from '../sources/refund-payment'
import type { LedgerSourceDef } from '../sources/types'
import { writeEntries } from '../write'
import { writeCoveredLinks } from './cover'
import { countedGrnIds, type WorkedOutLine, workedOutLines } from './worked-out'

// The worked-out tests' tools (Finance slice 3 plan §9 "Worked out"): move a source's day behind
// the guards (the services date everything today), cover a company as approval will, and sum
// what the slice 2 builders post over the covered keys, to compare with the worked-out lines.

type Dated = {
  receipts: 'received_on'
  receipt_reversals: 'created_at'
  subscription_endings: 'ended_on'
  refund_payments: 'paid_on'
}

/** Sets a source's day (a reversal's to noon in Lagos that day), past every guard. */
export async function backdate<T extends keyof Dated>(
  tx: DbOrTx,
  table: T,
  where: { column: 'id' | 'receipt_id'; id: string },
  day: string,
) {
  const column = sql.identifier(
    {
      receipts: 'received_on',
      receipt_reversals: 'created_at',
      subscription_endings: 'ended_on',
      refund_payments: 'paid_on',
    }[table],
  )
  const value = table === 'receipt_reversals' ? `${day}T11:00:00Z` : day
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update ${sql.identifier(table)} set ${column} = ${value}
    where ${sql.identifier(where.column)} = ${where.id}`)
  await tx.execute(sql`set local session_replication_role = origin`)
}

const SOURCES: Record<string, LedgerSourceDef> = {
  receipt: receiptSource,
  opening_position: openingPositionSource,
  refund: refundDueSource,
  refund_payment: refundPaymentSource,
  grn: grnSource,
}

const ROLES = new Set<string>(Object.values(WORKED_OUT_ROLES))

export type Company = { organizationId: string; entityId: string; startOn: string }

/** Covers the company as at its start (counting deliveries now); returns what was written. */
export async function cover(tx: DbOrTx, c: Company) {
  const counted = await countedGrnIds(tx, c)
  const written = await writeCoveredLinks(tx, { ...c, countedGrnIds: counted })
  return { counted, written }
}

/** The covered keys' builder lines on the four worked-out roles. Run after `cover`. */
export async function builderLines(tx: DbOrTx, c: Company): Promise<DraftLine[]> {
  const links = await tx.execute<{ source_type: string; source_id: string; event: string }>(sql`
    select source_type::text, source_id, event::text from posting_links
    where organization_id = ${c.organizationId} and entity_id = ${c.entityId}
      and outcome = 'covered'
    order by source_type, source_id, event`)
  const books: Books = {
    companyName: 'Test company',
    ledgerStartOn: c.startOn,
    openingSentAt: new Date(),
    startedAt: new Date(),
    lockedThrough: null,
  }
  const out: DraftLine[] = []
  for (const l of links.rows) {
    const source = SOURCES[l.source_type]
    if (!source) throw new Error(`no builder for ${l.source_type}`)
    const key = { source: l.source_type, id: l.source_id, event: l.event } as Parameters<
      LedgerSourceDef['build']
    >[2]
    const built = await source.build(tx, c.organizationId, key, books)
    if (built.kind === 'entry') out.push(...built.lines)
  }
  return out.filter((l) => 'role' in l.target && ROLES.has(l.target.role))
}

/** Signed sums (credit positive) by role, sale, contact, project, currency and rate. */
export function sums(lines: readonly (DraftLine | WorkedOutLine)[]): Record<string, string> {
  const map = new Map<string, { ngn: Decimal; amount: Decimal }>()
  for (const l of lines) {
    const role = 'role' in l.target ? l.target.role : 'other'
    const d = l.dims
    const key = [role, d.subscriptionId, d.contactId, d.projectId, l.currency, l.fx?.rate ?? '']
      .map((v) => v ?? '')
      .join('|')
    const sign = l.side === 'credit' ? 1 : -1
    const s = map.get(key) ?? { ngn: new Decimal(0), amount: new Decimal(0) }
    s.ngn = s.ngn.plus(new Decimal(l.ngn).times(sign))
    s.amount = s.amount.plus(new Decimal(l.amount).times(sign))
    map.set(key, s)
  }
  return Object.fromEntries(
    [...map.entries()]
      .filter(([, s]) => !(s.ngn.isZero() && s.amount.isZero()))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, s]) => [k, `${s.ngn.toFixed(2)} ${s.amount.toFixed(2)}`]),
  )
}

/** The worked-out lines as at the company's start, with the deliveries counted now. */
export async function workedOutNow(tx: DbOrTx, c: Company) {
  return workedOutLines(tx, { ...c, countedGrnIds: await countedGrnIds(tx, c) })
}

/** "Cr 2200 25500000.00", foreign "Cr 2200 24696000.00 GBP 12600.00 @1960.000000". */
export function lineText(l: WorkedOutLine): string {
  const code = {
    buyer_money_held: '2200',
    buyer_charges_held: '2210',
    refunds_payable: '2220',
    goods_not_billed: '2120',
  }[l.kind]
  const base = `${l.side === 'credit' ? 'Cr' : 'Dr'} ${code} ${l.ngn}`
  return l.currency === 'NGN' ? base : `${base} ${l.currency} ${l.amount} @${l.fx?.rate ?? ''}`
}

class Rolled extends Error {}

/**
 * Posts the worked-out lines as the opening entry (balanced on 3200), dated the start, in the
 * caller's transaction, with the books marked started on `startOn` as approval leaves them.
 * Returns how many lines it wrote.
 */
export async function postWorkedOut(
  tx: DbOrTx,
  c: Company & { userId: string },
  lines: readonly WorkedOutLine[],
): Promise<number> {
  const equity = balancingLine({ role: 'opening_balance_equity' }, lines, {}, 'Opening balances')
  const all = present([...lines, equity])
  if (all.length === 0) return 0
  const actor = { organizationId: c.organizationId, userId: c.userId, name: 'Test' }
  await ensureLedgerReady(tx, actor)
  // Started as approval will start it (PR 3), so the entry is dated the start.
  const books = sql`organization_id = ${c.organizationId} and entity_id = ${c.entityId}`
  await tx.execute(sql`update books_settings
    set ledger_start_on = ${c.startOn}, opening_sent_at = now() where ${books}`)
  await tx.execute(sql`update books_settings set started_at = now() where ${books}`)
  const accounts = await resolveAccounts(tx, actor, all)
  const built = {
    kind: 'entry' as const,
    event: 'posted' as const,
    entryDate: c.startOn,
    description: 'Opening balances',
    reversesEntryId: null,
    reason: null,
    approvalRequestId: null,
    lines: all,
  }
  const key = { source: 'opening_balance' as const, id: randomUUID(), event: 'posted' as const }
  await writeEntries(tx, actor, c.entityId, [{ key, built, accounts }])
  return all.length
}

/**
 * Writes the worked-out lines as one entry (balanced on 3200) in a savepoint, then rolls it back:
 * every line must pass the journal line checks as written, not just sum right. Throws what the
 * database refused.
 */
export async function writeWorkedOut(
  tx: DbOrTx,
  c: Company & { userId: string },
  lines: readonly WorkedOutLine[],
): Promise<number> {
  let written = 0
  await tx
    .transaction(async (inner) => {
      written = await postWorkedOut(inner, c, lines)
      throw new Rolled()
    })
    .catch((e: unknown) => {
      if (!(e instanceof Rolled)) throw e
    })
  return written
}
