import { appendFileSync } from 'node:fs'
import { lagosTodayIso, remitInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import { logger } from '@/lib/logger'
import { WHT_PAYABLE_CHECK, WHT_TO_REMIT_CHECK } from '@/modules/ledger/close/checklist/wht'
import { contextFor, createEntity, createMember, createVendor } from '@/test/factories'
import { approveAs, settleCommittedFiles } from '../bills/bills.approve.test-world'
import { PAID_ON, payWorld } from '../bills/bills.pay.test-world'
import { p95 } from '../perf.test-world'
import { DRAIN_BATCH, drainOrganization, emailCreditNotes } from './credit-note-send'
import { periodPayments } from './period-payments'
import { leftQuery, openMonthsQuery, readTaxesMonth } from './periods'
import { recordRemittance } from './remit'
import { remitStart } from './remit-read'
import { reverseRemittance } from './reverse-remittance'
import { exportSchedule } from './schedule-export'
import {
  clearPayments,
  months,
  type Payment,
  startBooksLike,
  writeHistory,
} from './taxes.history.test-world'
import { DEC, nrsKey, REMIT_ON, type TaxesWorld, taxesWorld } from './taxes.test-world'
import { readTaxesDue } from './taxes-due'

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
// PR 3: Taxes due next at p95, the schedule export of December's 5,002 lines, and the two
// checklist items together at p95 (inside the checklist's 400 ms for the whole list).
const TILE_MS = 50
const EXPORT_MS = 1_000
const CHECKS_MS = 150
// Twelve open months, every one of them mixed across three authorities, 14,400 payments left: the
// tile's detail reads each payment's WHT line (the authority isn't on the payment). PR 3 measured
// 57 ms against the month page's 100; PR 4's covering index on bill_payment_wht (0116) makes those
// reads index-only, so it is held to the tile's own 50 ms. Half of each month's NRS payments were
// remitted and the remittance reversed (0086), so the anti-join on reversals is measured too.
const OPEN12_TILE_MS = 50
// PR 4: asking to reverse a 5,000-payment remittance, and its last approval (the reversal row, a
// 301-line mirror, 5,000 notes cancelled, 2,500 of them emailed, their vendors told).
const REVERSE_ASK_MS = 1_000
const REVERSE_MS = 2_000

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
          'wht_remittance_reversals',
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
          expect(lines).toContain('Index Only Scan using bill_payments_wht_open_cover_idx')
        }

        const ctx = await contextFor(db, w.tunde.user, w.org, w.storage)
        const month = await p95(RUNS, () =>
          readTaxesMonth(ctx, { entityId: w.victoria.id, month: DEC }, REMIT_ON),
        )
        const page = await p95(RUNS, () =>
          periodPayments(ctx, { ...nrsKey(w), filter: 'all', page: 3, pageSize: 50 }),
        )
        // PR 3, before December is remitted: 5,002 payments left, every earlier month remitted.
        const tile = await p95(RUNS, () => readTaxesDue(ctx, {}, REMIT_ON))
        expect((await readTaxesDue(ctx, {}, REMIT_ON))?.next).toMatchObject({ month: DEC })
        const exportStarted = performance.now()
        const csv = await exportSchedule(ctx, nrsKey(w), REMIT_ON)
        const exported = performance.now() - exportStarted
        expect((await csv.text()).trimEnd().split('\r\n')).toHaveLength(7 + CURRENT + 2)
        // A fresh scope each run: each checklist run reads its sums once, keyed by its scope.
        const scope = () => ({
          organizationId: w.org.id,
          entityId: w.victoria.id,
          companyName: 'Victoria Gardens Dev. Ltd',
          span: { from: '2026-12-01', through: '2026-12-31', label: 'December 2026' },
          startOn: '2026-11-30',
          viewer: ctx.member,
        })
        const checks = await p95(RUNS, async () => {
          const s = scope()
          await WHT_TO_REMIT_CHECK.run(db, s)
          await WHT_PAYABLE_CHECK.run(db, s)
        })
        logger.info('taxes perf PR 3', { tile, exported, checks })
        if (process.env.PERF_OUT)
          appendFileSync(process.env.PERF_OUT, `${JSON.stringify({ tile, exported, checks })}\n`)
        expect(tile).toBeLessThan(TILE_MS)
        expect(exported).toBeLessThan(EXPORT_MS)
        expect(checks).toBeLessThan(CHECKS_MS)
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

  it(
    'reads Taxes due next and the WHT checks within budget with 12 open months',
    {
      timeout: 600_000,
    },
    () =>
      (async () => {
        // Two companies, each with a year of WHT to the NRS, Ogun and Lagos left unremitted (36
        // open periods each, 72 due dates over 24 distinct authority-months), 200 payments each.
        const w = (await db.transaction(async (tx) => {
          const w = await taxesWorld(tx)
          const other = await createEntity(tx, w.org, { name: 'Parkview Homes Ltd (books)' })
          await startBooksLike(tx, w, other.id)
          await clearPayments(tx, w)
          const rows: Payment[] = []
          for (const entityId of [w.victoria.id, other.id]) {
            for (const month of months('2026-01', 12)) {
              for (const who of ['nrs', 'Ogun', 'Lagos'] as const) {
                for (let i = 0; i < 200; i++) {
                  const day = String(1 + (i % 28)).padStart(2, '0')
                  const [, after = month] = months(month, 2)
                  const reversed =
                    who === 'nrs' && i % 2 === 0
                      ? { remittedOn: `${after}-05`, remittanceReversedOn: `${after}-10` }
                      : {}
                  rows.push({
                    entityId,
                    paidOn: `${month}-${day}`,
                    who,
                    amount: '20.00',
                    ...reversed,
                  })
                }
              }
            }
          }
          await writeHistory(tx, w, rows)
          return w
        })) as TaxesWorld
        for (const t of [
          'bill_payments',
          'bill_payment_wht',
          'wht_remittances',
          'wht_remittance_items',
          'wht_remittance_reversals',
        ])
          await db.execute(sql.raw(`vacuum analyze ${t}`))
        const ctx = await contextFor(db, w.tunde.user, w.org, w.storage)
        const tile = await p95(RUNS, () => readTaxesDue(ctx, {}, '2027-01-25'))
        const out = await readTaxesDue(ctx, {}, '2027-01-25')
        expect(out?.overdueCount).toBe(68)
        const checks = await p95(RUNS, async () => {
          const s = {
            organizationId: w.org.id,
            entityId: w.victoria.id,
            companyName: 'Victoria Gardens Dev. Ltd',
            span: { from: '2026-12-01', through: '2026-12-31', label: 'December 2026' },
            startOn: '2026-11-30',
            viewer: ctx.member,
          }
          await WHT_TO_REMIT_CHECK.run(db, s)
          await WHT_PAYABLE_CHECK.run(db, s)
        })
        logger.info('taxes perf 12 open months', { tile, checks })
        if (process.env.PERF_OUT)
          appendFileSync(process.env.PERF_OUT, `${JSON.stringify({ open12: { tile, checks } })}\n`)
        expect(tile).toBeLessThan(OPEN12_TILE_MS)
        expect(checks).toBeLessThan(CHECKS_MS)
      })(),
  )

  it(
    'asks to reverse a 5,000-payment remittance within 1 s and reverses it within 2 s',
    { timeout: 600_000 },
    () =>
      (async () => {
        const { w, aisha } = (await db.transaction(async (tx) => {
          const w = await taxesWorld(tx)
          const aisha = await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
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
          await tx.execute(sql`set local session_replication_role = replica`)
          await tx.execute(sql`
            with v as (select array[${vendorList}] as ids),
            p as (
              insert into bill_payments (organization_id, entity_id, bill_id, vendor_id, paid_on,
                collection_account_id, settled, wht_amount, bank_amount, settles_rest, payee_kind,
                payee_resident, payee_has_tax_id, payee_tax_id_last4, payee_small_declared,
                payer_small_company, month_before, request_key, recorded_by_user_id)
              select ${w.org.id}, ${w.victoria.id}, ${w.billId}, v.ids[1 + g % ${VENDORS}],
                ('2026-12-01'::date + (g % 20)), ${w.wema}, 1000, 20, 980, false, 'company', true,
                true, '0001', false, false, 0, uuidv7(), ${w.tunde.user.id}
              from generate_series(1, ${CURRENT}) g, v
              returning id
            )
            insert into bill_payment_wht (organization_id, entity_id, payment_id, bill_id,
              bill_line_id, position, category, rule_id, rate, multiplier, line_amount, base,
              amount, authority)
            select ${w.org.id}, ${w.victoria.id}, p.id, ${w.billId}, l.id, 1, 'supply_goods',
              r.id, 2, 1, 1000, 1000, 20, 'nrs'
            from p
            cross join (select id from vendor_bill_lines where bill_id = ${w.billId}
              order by position limit 1) l
            cross join (select id from statutory_rules where code = 'wht.supply_goods.resident'
              limit 1) r`)
          await tx.execute(sql`set local session_replication_role = origin`)
          await tx.execute(sql`update contacts set email = 'v' || left(id::text, 8) || '@example.com'
            where organization_id = ${w.org.id}`)
          await settleCommittedFiles(tx, w.org.id)
          return { w, aisha }
        })) as { w: TaxesWorld; aisha: Awaited<ReturnType<typeof createMember>> }
        const today = lagosTodayIso()
        const tunde = await contextFor(db, w.tunde.user, w.org, w.storage)
        const start = await remitStart(tunde, { ...nrsKey(w), paidOn: PAID_ON }, today)
        const out = await recordRemittance(
          tunde,
          remitInput.parse({
            ...nrsKey(w),
            requestKey: '0190d000-0000-7000-8000-000000000002',
            paidOn: PAID_ON,
            collectionAccountId: w.wema,
            reference: 'NRS-WHT-PERF-REV',
            expectedAmount: start.amount,
            expectedCount: start.count,
          }),
          today,
        )
        // Half the notes emailed, as the drain records them: one event each.
        await db.execute(sql`
          insert into audit_events (organization_id, actor_user_id, actor_name, action,
            target_type, target_id, target_label, metadata)
          select n.organization_id, ${w.tunde.user.id}, 'Tunde Bakare',
            'finance.wht_credit_note.emailed', 'wht_credit_note', n.id, 'WHT-CN', '{}'::jsonb
          from wht_credit_notes n
          where n.organization_id = ${w.org.id} and n.remittance_id = ${out.remittanceId}
            and n.number % 2 = 0`)
        for (const t of ['wht_credit_notes', 'wht_remittance_items', 'audit_events'])
          await db.execute(sql.raw(`vacuum analyze ${t}`))
        const asker = await contextFor(db, aisha.user, w.org, w.storage)
        const askStarted = performance.now()
        await reverseRemittance(asker, { remittanceId: out.remittanceId, reason: 'Wrong account.' })
        const ask = performance.now() - askStarted
        const r = await db.execute<{ id: string }>(sql`select id from approval_requests
          where organization_id = ${w.org.id} and action_key = 'finance.wht_remittance.reverse'
            and status = 'pending'`)
        const owner = await contextFor(db, w.org.owner, w.org, w.storage)
        const reverseStarted = performance.now()
        const done = await approveAs(owner, r.rows[0]?.id ?? '')
        const reverse = performance.now() - reverseStarted
        const told = done.emails.filter((e) => e.tag === 'wht_credit_note_cancelled')
        expect(told.length).toBeGreaterThan(0)
        logger.info('taxes perf reversal', { ask, reverse })
        if (process.env.PERF_OUT)
          appendFileSync(
            process.env.PERF_OUT,
            `${JSON.stringify({ reversal: { ask, reverse } })}\n`,
          )
        expect(ask).toBeLessThan(REVERSE_ASK_MS)
        expect(reverse).toBeLessThan(REVERSE_MS)
      })(),
  )
})
