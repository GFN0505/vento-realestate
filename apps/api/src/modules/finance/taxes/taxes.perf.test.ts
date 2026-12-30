import { appendFileSync } from 'node:fs'
import { remitInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import { logger } from '@/lib/logger'
import { contextFor, createVendor } from '@/test/factories'
import { settleCommittedFiles } from '../bills/bills.approve.test-world'
import { payWorld } from '../bills/bills.pay.test-world'
import { p95 } from '../perf.test-world'
import { DRAIN_BATCH, drainOrganization, emailCreditNotes } from './credit-note-send'
import { periodPayments } from './period-payments'
import { leftQuery, openMonthsQuery, readTaxesMonth } from './periods'
import { recordRemittance } from './remit'
import { remitStart } from './remit-read'
import { DEC, nrsKey, REMIT_ON, type TaxesWorld, taxesWorld } from './taxes.test-world'

// Finance slice 10 plan §9 "Perf" (PR 1's part): a company with 200,000 earlier payments with WHT,
// all remitted, and 5,000 in December to 300 vendors. `taxes.month` and a `taxes.payments` page
// within 100 ms at p95; `remit` covering the 5,000 (items, 5,000 credit notes, a 301-line entry
// and the commit checks) within 2 s. The volume is typed straight in with the guards off, then
// the guards are back on for the reads and the remittance. Committed (and vacuumed, as a live
// table is), so it runs on a throwaway database only. Heavy, so it
// runs alone on demand: `PERF=1 pnpm --filter @vento/api exec vitest run taxes.perf`.

const HISTORY = 200_000
const CURRENT = 5_000
const VENDORS = 300
const NOISE = 600_000
const READ_MS = 100
const REMIT_MS = 2_000
const RUNS = 20
const DRAIN_MS = 3_000
const QUEUE_MS = 1_000

describe.skipIf(process.env.PERF !== '1')('taxes at volume', () => {
  it(
    'reads the month and a page within 100 ms and remits 5,000 within 2 s',
    { timeout: 900_000 },
    () =>
      (async () => {
        const { w, vendors } = (await db.transaction(async (tx) => {
          const w = await taxesWorld(tx)
          const vendors: string[] = []
          for (let i = 0; i < VENDORS; i += 1) {
            const v = await createVendor(tx, w.org, {
              name: `Vendor ${i + 1} Ltd`,
              tin: `${String(10_000_000 + i)}-0001`,
              vatRegistered: false,
            })
            vendors.push(v.id)
          }
          const vendorList = sql.join(
            vendors.map((id) => sql`${id}::uuid`),
            sql`, `,
          )
          const head = sql`${w.org.id}::uuid, ${w.victoria.id}::uuid, ${w.billId}::uuid`
          await tx.execute(sql`set local session_replication_role = replica`)
          // 200,000 payments over Jan 2025 – Nov 2026 and 5,000 over 1–20 Dec 2026, ₦20.00 WHT each.
          const payments = (count: number, day: ReturnType<typeof sql>) => sql`
        with v as (select array[${vendorList}] as ids),
        p as (
          insert into bill_payments (organization_id, entity_id, bill_id, vendor_id, paid_on,
            collection_account_id, settled, wht_amount, bank_amount, settles_rest, payee_kind,
            payee_resident, payee_has_tax_id, payee_tax_id_last4, payee_small_declared,
            payer_small_company, month_before, request_key, recorded_by_user_id)
          select ${head}, v.ids[1 + g % ${VENDORS}], ${day}, ${w.wema}, 1000, 20, 980, false,
            'company', true, true, '0001', false, false, 0, uuidv7(), ${w.tunde.user.id}
          from generate_series(1, ${count}) g, v
          returning id
        )
        insert into bill_payment_wht (organization_id, entity_id, payment_id, bill_id,
          bill_line_id, position, category, rule_id, rate, multiplier, line_amount, base, amount,
          authority)
        select ${w.org.id}, ${w.victoria.id}, p.id, ${w.billId}, l.id, 1, 'supply_goods', r.id,
          2, 1, 1000, 1000, 20, 'nrs'
        from p
        cross join (select id from vendor_bill_lines where bill_id = ${w.billId}
          order by position limit 1) l
        cross join (select id from statutory_rules where code = 'wht.supply_goods.resident'
          limit 1) r`
          await tx.execute(payments(HISTORY, sql`('2025-01-01'::date + (g % 699))`))
          await tx.execute(payments(CURRENT, sql`('2026-12-01'::date + (g % 20))`))
          // Other developers share the table, as they do live: 600,000 payments with WHT in
          // another organization, so the company's own rows are a part of it, not all of it.
          const other = await payWorld(tx)
          await tx.execute(sql`
            insert into bill_payments (organization_id, entity_id, bill_id, vendor_id, paid_on,
              collection_account_id, settled, wht_amount, bank_amount, settles_rest, payee_kind,
              payee_resident, payee_has_tax_id, payee_tax_id_last4, payee_small_declared,
              payer_small_company, month_before, request_key, recorded_by_user_id)
            select ${other.org.id}, ${other.victoria.id}, ${other.billId}, ${other.bua.id},
              ('2025-01-01'::date + (g % 699)), ${other.wema}, 1000, 20, 980, false, 'company',
              true, true, '0001', false, false, 0, uuidv7(), ${other.tunde.user.id}
            from generate_series(1, ${NOISE}) g`)
          // Every earlier month remitted on the 15th of the next, its items over all its payments.
          await tx.execute(sql`
        insert into wht_remittances (organization_id, entity_id, authority, period_month, paid_on,
          collection_account_id, amount, payment_count, reference, request_key,
          recorded_by_user_id)
        select ${w.org.id}, ${w.victoria.id}, 'nrs', m.month, (m.month + interval '1 month 14 days')::date,
          ${w.wema}, m.amount, m.n, 'NRS-HIST', uuidv7(), ${w.tunde.user.id}
        from (select date_trunc('month', paid_on)::date as month, sum(wht_amount) as amount,
            count(*)::int as n
          from bill_payments where organization_id = ${w.org.id} and paid_on < '2026-12-01'
          group by 1) m`)
          await tx.execute(sql`
        insert into wht_remittance_items (organization_id, entity_id, remittance_id, payment_id,
          vendor_id, amount)
        select p.organization_id, p.entity_id, r.id, p.id, p.vendor_id, p.wht_amount
        from bill_payments p
        join wht_remittances r on r.organization_id = p.organization_id
          and r.period_month = date_trunc('month', p.paid_on)::date
        where p.organization_id = ${w.org.id} and p.paid_on < '2026-12-01'`)
          await tx.execute(sql`set local session_replication_role = origin`)
          await settleCommittedFiles(tx, w.org.id)
          return { w, vendors }
        })) as { w: TaxesWorld; vendors: string[] }
        expect(vendors).toHaveLength(VENDORS)
        // Committed and vacuumed, as a live table is: the visibility map lets the sums read the
        // partial index alone.
        for (const t of [
          'bill_payments',
          'bill_payment_wht',
          'bill_payment_reversals',
          'wht_remittances',
          'wht_remittance_items',
        ])
          await db.execute(sql.raw(`vacuum analyze ${t}`))

        const company = [{ id: w.victoria.id, name: 'Victoria Gardens Dev. Ltd' }]
        // The totals the month reads first (everything before December remitted), and the
        // grouped months: both read the partial index alone.
        for (const [name, q] of [
          ['leftQuery', leftQuery(w.org.id, company, '2026-12-01')],
          ['openMonthsQuery', openMonthsQuery(w.org.id, company, null)],
        ] as const) {
          const plan = await db.execute<{ 'QUERY PLAN': string }>(
            sql`explain (analyze, buffers) ${q}`,
          )
          const lines = plan.rows.map((r) => r['QUERY PLAN']).join('\n')
          logger.info('taxes perf plan', { name, plan: lines })
          if (process.env.PERF_OUT) appendFileSync(process.env.PERF_OUT, `-- ${name}\n${lines}\n`)
          expect(lines).toContain('Index Only Scan using bill_payments_wht_open_idx')
        }

        const ctx = await contextFor(db, w.tunde.user, w.org, w.storage)
        const month = await p95(RUNS, () =>
          readTaxesMonth(ctx, { entityId: w.victoria.id, month: DEC }, REMIT_ON),
        )
        const page = await p95(RUNS, () =>
          periodPayments(ctx, { ...nrsKey(w), filter: 'all', page: 3, pageSize: 50 }),
        )
        const start = await remitStart(ctx, { ...nrsKey(w), paidOn: REMIT_ON }, REMIT_ON)
        expect(start.count).toBe(CURRENT + 2)
        const input = remitInput.parse({
          ...nrsKey(w),
          requestKey: '0190d000-0000-7000-8000-000000000001',
          paidOn: REMIT_ON,
          collectionAccountId: w.wema,
          reference: 'NRS-WHT-PERF',
          expectedAmount: start.amount,
          expectedCount: start.count,
        })
        const started = performance.now()
        // Its own transaction, so the time includes the commit checks.
        const out = await recordRemittance(ctx, input, REMIT_ON)
        const remit = performance.now() - started
        expect(out.creditNotes).toBe(CURRENT + 2)
        // PR 2: Email credit notes on the 5,000-note remittance (lock, today's counts, queue)
        // within 1 s, then a drain batch of 50 (render, store, one email per vendor) within 3 s.
        await db.execute(sql`update contacts set email = 'v' || left(id::text, 8) || '@example.com'
          where organization_id = ${w.org.id}`)
        const queueStarted = performance.now()
        const queued = await emailCreditNotes(ctx, { remittanceId: out.remittanceId })
        const queue = performance.now() - queueStarted
        expect(queued.queued).toBe(CURRENT + 2)
        const mailer = createMemoryTransport()
        const drainStarted = performance.now()
        const drained = await drainOrganization({ db, storage: w.storage, mailer }, w.org.id, {
          remittanceId: out.remittanceId,
          maxBatches: 1,
        })
        const drain = performance.now() - drainStarted
        expect(drained.sent).toBe(DRAIN_BATCH)
        logger.info('taxes perf', { month, page, remit, queue, drain, emails: drained.emails })
        if (process.env.PERF_OUT)
          appendFileSync(
            process.env.PERF_OUT,
            `${JSON.stringify({ month, page, remit, queue, drain })}\n`,
          )
        expect(month).toBeLessThan(READ_MS)
        expect(page).toBeLessThan(READ_MS)
        expect(remit).toBeLessThan(REMIT_MS)
        expect(queue).toBeLessThan(QUEUE_MS)
        expect(drain).toBeLessThan(DRAIN_MS)
      })(),
  )
})
