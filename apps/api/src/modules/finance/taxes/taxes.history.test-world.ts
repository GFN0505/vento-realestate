import { randomUUID } from 'node:crypto'
import { Decimal } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { TaxesWorld } from './taxes.test-world'

// A seeded WHT history typed straight into the tables (guards off), for differential tests of the
// sums behind openMonths, the tile and the checklist. The rows keep 0085's facts: a remittance
// covers live payments of its own month and authority, paid on or before its day, and a covered
// payment is never reversed. With decision 0086 a remittance may be reversed (all its payments
// together), after which its payments may be remitted again or reversed.

export type Who = 'nrs' | 'Ogun' | 'Lagos'
export type Payment = {
  entityId: string
  paidOn: string
  who: Who
  amount: string
  /** The day the payment was reversed. */
  reversedOn?: string
  /** The day the authority was paid for it. */
  remittedOn?: string
  /** The day that remittance was reversed (0086); every payment it covered shares it. */
  remittanceReversedOn?: string
  /** The day it was remitted again after that reversal (may be dated before the reversal). */
  reRemittedOn?: string
}

/** A small deterministic generator (LCG): the same seed gives the same history. */
export function seeded(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const authorityOf = (who: Who) =>
  who === 'nrs'
    ? { authority: 'nrs', authority_state: null }
    : { authority: 'state', authority_state: who }

const inReplica = async (tx: DbOrTx, run: () => Promise<void>) => {
  await tx.execute(sql`set local session_replication_role = replica`)
  await run()
  await tx.execute(sql`set local session_replication_role = origin`)
}

/** Starts another company's books on Victoria's day (30 Nov 2026), guards off. */
export async function startBooksLike(tx: DbOrTx, w: TaxesWorld, entityId: string) {
  await inReplica(tx, async () => {
    const out =
      await tx.execute(sql`update books_settings b set ledger_start_on = v.ledger_start_on,
        opening_sent_at = v.opening_sent_at, started_at = v.started_at
      from books_settings v
      where b.organization_id = ${w.org.id} and b.entity_id = ${entityId}
        and v.organization_id = b.organization_id and v.entity_id = ${w.victoria.id}`)
    if (out.rowCount === 0) {
      await tx.execute(sql`insert into books_settings
        select (jsonb_populate_record(null::books_settings,
          to_jsonb(v) || jsonb_build_object('entity_id', ${entityId}::text))).*
        from books_settings v
        where v.organization_id = ${w.org.id} and v.entity_id = ${w.victoria.id}`)
    }
  })
}

/** Takes the world's own payments out of the WHT sums, so a history stands alone. */
export async function clearPayments(tx: DbOrTx, w: TaxesWorld) {
  await inReplica(tx, async () => {
    await tx.execute(sql`update bill_payments set wht_amount = 0, bank_amount = settled
      where organization_id = ${w.org.id}`)
  })
}

/** Writes the history, cloning BUA's payment and WHT line for every row. */
export async function writeHistory(tx: DbOrTx, w: TaxesWorld, payments: readonly Payment[]) {
  const rows = payments.map((p) => ({ ...p, id: randomUUID() }))
  const pay = rows.map((p) => ({
    id: p.id,
    entity_id: p.entityId,
    paid_on: p.paidOn,
    request_key: randomUUID(),
    settled: new Decimal(p.amount).times(10).toFixed(2),
    wht_amount: p.amount,
    bank_amount: new Decimal(p.amount).times(9).toFixed(2),
  }))
  const lines = rows.map((p) => ({
    id: randomUUID(),
    entity_id: p.entityId,
    payment_id: p.id,
    line_amount: new Decimal(p.amount).times(50).toFixed(2),
    base: new Decimal(p.amount).times(50).toFixed(2),
    amount: p.amount,
    ...authorityOf(p.who),
  }))
  const gone = rows.filter((p) => p.reversedOn)
  type Group = { rows: typeof rows; on: string; reversedOn: string | null }
  const groups = new Map<string, Group>()
  const add = (p: (typeof rows)[number], on: string, reversedOn: string | null) => {
    const key = [p.entityId, p.paidOn.slice(0, 7), p.who, on, reversedOn ?? ''].join('|')
    const g = groups.get(key) ?? { rows: [], on, reversedOn }
    g.rows.push(p)
    groups.set(key, g)
  }
  for (const p of rows) {
    if (p.remittedOn) add(p, p.remittedOn, p.remittanceReversedOn ?? null)
    if (p.reRemittedOn) add(p, p.reRemittedOn, null)
  }
  await inReplica(tx, async () => {
    // The template rows first read, so a cleared world (wht 0) still clones.
    await tx.execute(sql`
      insert into bill_payments
      select (jsonb_populate_record(null::bill_payments, to_jsonb(t) || x.value)).*
      from bill_payments t, jsonb_array_elements(${JSON.stringify(pay)}::jsonb) x
      where t.organization_id = ${w.org.id} and t.id = ${w.buaPayment}`)
    await tx.execute(sql`
      insert into bill_payment_wht
      select (jsonb_populate_record(null::bill_payment_wht, to_jsonb(t) || x.value)).*
      from (select * from bill_payment_wht where organization_id = ${w.org.id}
        and payment_id = ${w.buaPayment} and amount > 0 order by position limit 1) t,
      jsonb_array_elements(${JSON.stringify(lines)}::jsonb) x`)
    for (const p of gone) {
      await tx.execute(sql`insert into bill_payment_reversals (organization_id, entity_id,
          payment_id, bill_id, reason, reversed_on, approval_request_id, asked_by_user_id,
          reversed_by_user_id)
        values (${w.org.id}, ${p.entityId}, ${p.id}, ${w.billId}, 'Wrong bill', ${p.reversedOn},
          ${randomUUID()}, ${w.org.owner.id}, ${w.org.owner.id})`)
    }
    for (const g of groups.values()) {
      const covered = g.rows
      const [first] = covered
      if (!first) continue
      const id = randomUUID()
      const total = covered.reduce((t, p) => t.plus(p.amount), new Decimal(0)).toFixed(2)
      const { authority, authority_state } = authorityOf(first.who)
      await tx.execute(sql`insert into wht_remittances (id, organization_id, entity_id, authority,
          authority_state, period_month, paid_on, collection_account_id, amount, payment_count,
          reference, request_key, recorded_by_user_id)
        values (${id}, ${w.org.id}, ${first.entityId}, ${authority}, ${authority_state},
          ${`${first.paidOn.slice(0, 7)}-01`}, ${g.on}, ${w.wema}, ${total},
          ${covered.length}, 'REF', ${randomUUID()}, ${w.org.owner.id})`)
      for (const p of covered) {
        await tx.execute(sql`insert into wht_remittance_items (organization_id, entity_id,
            remittance_id, payment_id, vendor_id, amount)
          values (${w.org.id}, ${p.entityId}, ${id}, ${p.id}, ${w.bua.id}, ${p.amount})`)
      }
      if (g.reversedOn) {
        await tx.execute(sql`insert into wht_remittance_reversals (organization_id, entity_id,
            remittance_id, reason, reversed_on, approval_request_id, asked_by_user_id,
            reversed_by_user_id)
          values (${w.org.id}, ${first.entityId}, ${id}, 'Wrong account', ${g.reversedOn},
            ${randomUUID()}, ${w.org.owner.id}, ${w.org.owner.id})`)
      }
    }
  })
  return rows
}

/** "2024-07", … `count` months on. */
export function months(from: string, count: number): string[] {
  const [y = 0, m = 1] = from.split('-').map(Number)
  return Array.from({ length: count }, (_, i) => {
    const n = y * 12 + (m - 1) + i
    return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`
  })
}

/**
 * A random history: empty months, months with several payments of each authority, some reversed,
 * and each month and authority remitted whole, in part or not at all. `settledBefore` months
 * before this index are always fully remitted for companies that want only recent WHT open.
 */
export function randomHistory(
  seed: number,
  entityId: string,
  span: readonly string[],
  o: { gap?: number; remit?: number; reverseRemittance?: number } = {},
): Payment[] {
  const next = seeded(seed)
  const out: Payment[] = []
  for (const month of span) {
    if (next() < (o.gap ?? 0.35)) continue
    for (const who of ['nrs', 'Ogun', 'Lagos'] as const) {
      const n = Math.floor(next() * 4)
      const fate = next()
      for (let i = 0; i < n; i++) {
        const day = String(1 + Math.floor(next() * 28)).padStart(2, '0')
        const amount = (1 + Math.floor(next() * 10_000_000)) / 100
        const p: Payment = {
          entityId,
          paidOn: `${month}-${day}`,
          who,
          amount: amount.toFixed(2),
        }
        const [, nextMonth = month] = months(month, 2)
        const later = `${nextMonth}-${String(1 + Math.floor(next() * 28)).padStart(2, '0')}`
        const covered = fate < (o.remit ?? 0.6) || (fate < (o.remit ?? 0.6) + 0.2 && i % 2 === 0)
        if (next() < 0.15) p.reversedOn = later
        else if (covered) p.remittedOn = later
        out.push(p)
      }
      // Decision 0086, only when asked (so other seeds keep their histories): the month's
      // remittance reversed two months on, then remitted again (on either side of the reversal,
      // so as at some days both count) or its payments reversed after it, or left to remit.
      const rate = o.reverseRemittance ?? 0
      if (rate === 0) continue
      const mine = out.filter((p) => p.paidOn.startsWith(month) && p.who === who && p.remittedOn)
      if (mine.length === 0 || next() >= rate) continue
      const [, , plus2 = month] = months(month, 3)
      const dayOf = () => String(1 + Math.floor(next() * 28)).padStart(2, '0')
      const reversedOn = `${plus2}-${dayOf()}`
      const after = next()
      const again = `${next() < 0.5 ? months(month, 2)[1] : plus2}-${dayOf()}`
      for (const p of mine) {
        p.remittanceReversedOn = reversedOn
        if (after < 0.5) p.reRemittedOn = again
        else if (after < 0.75 && next() < 0.5) p.reversedOn = `${months(month, 4)[3]}-${dayOf()}`
      }
    }
  }
  return out
}
