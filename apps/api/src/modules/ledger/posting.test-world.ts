import { addDays, Decimal } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { ledgerAccounts, units } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { saleInput } from '@/modules/sales/subscriptions.test-world'
import { createPriceList, startBooks } from '@/test/factories'
import { refundsWorld } from '../payments/refunds/refunds.test-world'

// The posting tests' world (Finance slice 2 plan §9, "Posting"): the refunds world (Victoria
// Gardens Dev. Ltd with Wema ··6789 NGN and Wema GBP and USD, Parkview with Access) and a way to
// read each company's ledger back as plain lines: "Dr 2200 25500000.00", foreign lines with their
// currency amount and rate.

/** The last day of `iso`'s month: locking it locks that day. */
export function monthEndOf(iso: string): string {
  const [y = 0, m = 0] = iso.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
  return addDays(next, -1)
}

/** The day before the books in Vento Real Estate: a month before the receipts. */
export const START = addDays(TODAY, -30)

export async function postingWorld(tx: DbOrTx, o: { started?: boolean } = {}) {
  const w = await refundsWorld(tx)
  if (o.started !== false) await startBooks(tx, w.org, w.victoria.id, { startOn: START })
  /**
   * An offered sale in Parkview Residences on 24 months at ₦85,000,000 with a ₦4,250,000 legal
   * fee due with the deposit (from its own approved list), and Parkview's books started.
   */
  const parkviewSaleWithFee = async () => {
    await startBooks(tx, w.org, w.parkview.id, { startOn: START })
    const [u] = await tx
      .select({ id: units.id, typeId: units.unitTypeId })
      .from(units)
      .where(and(eq(units.organizationId, w.org.id), eq(units.projectId, w.pv.id)))
      .limit(1)
    if (!u) throw new Error('no Parkview unit')
    const fee = { name: 'Legal fee', basis: 'fixed' as const, amount: '4250000.00' }
    const list = await createPriceList(tx, w.org, w.pv, {
      status: 'approved',
      effectiveFrom: TODAY,
      prices: [{ typeId: u.typeId, price: '85000000.00' }],
      charges: [{ ...fee, due: 'with_deposit' }],
    })
    const out = await w.client(w.grace.user).client.sales.subscriptions.create(
      saleInput({
        unitId: u.id,
        contactId: w.adaeze.id,
        priceListId: list.id,
        listPrice: '85000000.00',
        plan: w.plan24,
        emailLetter: false,
        charges: [{ label: fee.name, amount: fee.amount, due: 'with_deposit' }],
      }),
    )
    if (out.status !== 'created') throw new Error('expected created')
    return out.subscription.id
  }
  // The rate's date can't be after the day the money came in, so a back-dated receipt passes its day.
  const gbp = (rate: string, date: string = TODAY) => ({
    currency: 'GBP' as const,
    account: w.vgGbp,
    method: 'foreign_transfer' as const,
    fx: { rate, source: 'cbn_official' as const, date },
  })
  return { ...w, tx, parkviewSaleWithFee, gbp }
}
export type PostingWorld = Awaited<ReturnType<typeof postingWorld>>

type LineRow = {
  entry_id: string
  number: number
  entity_id: string
  entry_date: string
  source_type: string
  source_id: string
  event: string
  reverses_entry_id: string | null
  reason: string | null
  posted_by_user_id: string | null
  code: string
  debit: string
  credit: string
  currency: string
  currency_amount: string
  fx_rate: string | null
  subscription_id: string | null
  contact_id: string | null
  project_id: string | null
  collection_account_id: string | null
}

export type ReadEntry = {
  id: string
  number: number
  entityId: string
  entryDate: string
  key: string
  reverses: string | null
  reason: string | null
  postedBy: string | null
  lines: string[]
  rows: LineRow[]
}

/** "Dr 2200 24696000.00 GBP 12600.00 @1960.000000" */
function text(l: LineRow): string {
  const dr = new Decimal(l.debit).gt(0)
  const base = `${dr ? 'Dr' : 'Cr'} ${l.code} ${dr ? l.debit : l.credit}`
  return l.currency === 'NGN'
    ? base
    : `${base} ${l.currency} ${new Decimal(l.currency_amount).abs().toFixed(2)} @${l.fx_rate}`
}

/** Every entry in the organization (or one company), in number order. */
export async function ledgerOf(tx: DbOrTx, organizationId: string, entityId?: string) {
  const result = await tx.execute<LineRow>(sql`
    select e.id as entry_id, e.number, e.entity_id, e.entry_date::text as entry_date,
      e.source_type::text as source_type, e.source_id, e.event::text as event,
      e.reverses_entry_id, e.reason, e.posted_by_user_id, a.code, l.debit, l.credit, l.currency,
      l.currency_amount, l.fx_rate, l.subscription_id, l.contact_id, l.project_id,
      l.collection_account_id
    from journal_entries e
    join journal_lines l on l.organization_id = e.organization_id and l.entry_id = e.id
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where e.organization_id = ${organizationId}
      ${entityId ? sql`and e.entity_id = ${entityId}` : sql``}
    order by e.entity_id, e.number, l.position
  `)
  const entries = new Map<string, ReadEntry>()
  for (const r of result.rows) {
    const e = entries.get(r.entry_id) ?? {
      id: r.entry_id,
      number: r.number,
      entityId: r.entity_id,
      entryDate: r.entry_date,
      key: `${r.source_type}:${r.event}`,
      reverses: r.reverses_entry_id,
      reason: r.reason,
      postedBy: r.posted_by_user_id,
      lines: [],
      rows: [],
    }
    e.lines.push(text(r))
    e.rows.push(r)
    entries.set(r.entry_id, e)
  }
  return [...entries.values()]
}

/** The sale's balance on an account: naira (debit − credit) and currency amount. */
export async function saleBalance(
  tx: DbOrTx,
  organizationId: string,
  subscriptionId: string,
  code: string,
) {
  const result = await tx.execute<{ ngn: string; amount: string }>(sql`
    select coalesce(sum(l.debit - l.credit), 0)::text as ngn,
      coalesce(sum(l.currency_amount), 0)::text as amount
    from journal_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where l.organization_id = ${organizationId} and l.subscription_id = ${subscriptionId}
      and a.code = ${code}
  `)
  const row = result.rows[0]
  return {
    ngn: new Decimal(row?.ngn ?? 0).toFixed(2),
    amount: new Decimal(row?.amount ?? 0).toFixed(2),
  }
}

/** Switches an account off in a company behind the guards' backs, so the next line to it fails. */
export async function breakAccount(w: PostingWorld, code: string) {
  const [a] = await w.tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.organizationId, w.org.id), eq(ledgerAccounts.code, code)))
  if (!a) throw new Error(`no account ${code}`)
  // Needs a superuser or GRANT SET ON PARAMETER session_replication_role (test DB only).
  await w.tx.execute(sql`set local session_replication_role = replica`)
  await w.tx.execute(sql`update ledger_account_companies
    set switched_off_at = now(), switched_off_by_user_id = ${w.org.owner.id}
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id} and account_id = ${a.id}`)
  await w.tx.execute(sql`set local session_replication_role = origin`)
}

/** Rows in the ledger's own tables for the organization. */
export async function ledgerRowCount(tx: DbOrTx, organizationId: string) {
  const result = await tx.execute<{ n: number }>(sql`
    select ((select count(*) from journal_entries where organization_id = ${organizationId})
      + (select count(*) from journal_lines where organization_id = ${organizationId})
      + (select count(*) from posting_links where organization_id = ${organizationId}))::int as n
  `)
  return result.rows[0]?.n ?? -1
}
