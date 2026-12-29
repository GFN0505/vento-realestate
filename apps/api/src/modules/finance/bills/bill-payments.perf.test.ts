import { appendFileSync } from 'node:fs'
import { payBillInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { db } from '@/db/client'
import { logger } from '@/lib/logger'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { financeHome } from '../home.service'
import { financeOverview } from '../overview.service'
import { p95 } from '../perf.test-world'
import { readSpent } from '../spent'
import { rulesWorld, sentAndApproved, settleCommittedFiles } from './bills.approve.test-world'
import { BUA_TIN, PAID_ON, payWorld } from './bills.pay.test-world'
import type { BillsWorld } from './bills.test-world'
import { payBill } from './pay'
import { monthBefore } from './pay-facts'
import { payPreview } from './pay-read'

// Finance slice 9 plan §9 "Perf": on a 100-line bill, `payPreview` within 100 ms and `pay`
// within 300 ms at p95; the month's small-payer sum over 5,000 payments to one vendor within
// 20 ms (index `bill_payments_vendor_paid_idx`). PR 2: with 10,000 payments in the ledger over
// 2,000 approved bills, the overview (Spent included) and Finance home (Bills to pay included)
// stay within their own 200 ms budgets. Heavy, so it runs alone on demand:
// `PERF=1 pnpm --filter @vento/api exec vitest run bill-payments.perf`.

const LINES = 100
const PAYMENTS = 20
const PREVIEW_MS = 100
const PAY_MS = 300
const MONTH_MS = 20
const MANY = 5_000
const LEDGER_PAYMENTS = 10_000
const OPEN_BILLS = 2_000
/** The overview's and Finance home's budgets (overview.perf, home.perf). */
const PAGE_MS = 200
const RUNS = 20

/** A committed 100-line bill to BUA (₦1,000.00 a line, no VAT), approved. */
async function bigBill() {
  return (await db.transaction(async (tx) => {
    const w = await rulesWorld(tx)
    await tx.execute(sql`update contacts set tin = ${BUA_TIN}
      where organization_id = ${w.org.id} and id = ${w.bua.id}`)
    const account = await w.accountId('6100')
    const { id } = await sentAndApproved(
      w,
      tx,
      w.poBill({
        purchaseOrderId: null,
        invoiceNumber: 'PERF-PAY',
        invoiceTotal: '100000.00',
        lines: Array.from({ length: LINES }, (_, n) => ({
          kind: 'account' as const,
          accountId: account,
          description: `Item ${n + 1}`,
          amount: '1000.00',
          vat: 'none' as const,
          noVatReason: 'Exempt supply',
          whtCategory: 'supply_goods' as const,
        })),
      }),
    )
    await settleCommittedFiles(tx, w.org.id)
    return { w, id }
  })) as { w: BillsWorld; id: string }
}

const version = async (id: string) =>
  (await db.execute<{ version: number }>(sql`select version from vendor_bills where id = ${id}`))
    .rows[0]?.version ?? 0

describe.skipIf(process.env.PERF !== '1')('bill payments at 100 lines', () => {
  it('previews within 100 ms and pays within 300 ms', { timeout: 600_000 }, async () => {
    const { w, id } = await bigBill()
    const ctx = await contextFor(db, w.tunde.user, w.org, w.storage)
    const preview = await p95(PAYMENTS, async () =>
      payPreview(
        ctx,
        { billId: id, version: await version(id), settle: '100.00', paidOn: PAID_ON },
        PAID_ON,
      ),
    )
    const times: number[] = []
    for (let i = 0; i < PAYMENTS; i += 1) {
      const input = payBillInput.parse({
        billId: id,
        version: await version(id),
        requestKey: `0190a000-0000-7000-8000-${String(i + 1).padStart(12, '0')}`,
        settle: '100.00',
        paidOn: PAID_ON,
        collectionAccountId: w.wema,
      })
      const started = performance.now()
      await payBill(ctx, input, PAID_ON)
      times.push(performance.now() - started)
    }
    const pay = [...times].sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1] ?? 0
    logger.info('bill payments perf', { preview, pay, times })
    if (process.env.PERF_OUT)
      appendFileSync(process.env.PERF_OUT, `${JSON.stringify({ preview, pay })}\n`)
    expect(preview).toBeLessThan(PREVIEW_MS)
    expect(pay).toBeLessThan(PAY_MS)
  })

  it('sums a month of 5,000 payments to one vendor within 20 ms', { timeout: 600_000 }, () =>
    withRollback(async (tx) => {
      const { w, id } = await bigBill()
      // Volume only: the rows are typed straight in with the guards off, and rolled back.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`
        with p as (
          insert into bill_payments (organization_id, entity_id, bill_id, vendor_id, paid_on,
            collection_account_id, settled, wht_amount, bank_amount, settles_rest, payee_kind,
            payee_resident, payee_has_tax_id, payee_tax_id_last4, payee_small_declared,
            payer_small_company, month_before, request_key, recorded_by_user_id)
          select ${w.org.id}, ${w.victoria.id}, ${id}, ${w.bua.id},
            ('2026-12-01'::date + (g % 28)), ${w.wema}, 1, 0, 1, false, 'company', true, true,
            '0001', false, false, 0, uuidv7(), ${w.tunde.user.id}
          from generate_series(1, ${MANY}) g
          returning id
        )
        insert into bill_payment_wht (organization_id, entity_id, payment_id, bill_id,
          bill_line_id, position, category, rule_id, rate, multiplier, line_amount, base, amount,
          authority)
        select ${w.org.id}, ${w.victoria.id}, p.id, ${id}, l.id, 1, 'supply_goods', r.id, 2, 1,
          1000, 1, 0.02, 'nrs'
        from p
        cross join (select id from vendor_bill_lines where bill_id = ${id} and position = 1) l
        cross join (select id from statutory_rules where code = 'wht.supply_goods.resident'
          limit 1) r`)
      await tx.execute(sql`analyze bill_payments`)
      const ms = await p95(20, () =>
        monthBefore(tx, w.org.id, {
          entityId: w.victoria.id,
          vendorId: w.bua.id,
          paidOn: '2026-12-20',
        }),
      )
      logger.info('bill payments month sum', { ms })
      if (process.env.PERF_OUT)
        appendFileSync(process.env.PERF_OUT, `${JSON.stringify({ month: ms })}\n`)
      expect(ms).toBeLessThan(MONTH_MS)
    }),
  )
})

/**
 * Copies a row once per `perf_ids` row (`p`: `g`, `file_id`, `bill_id`) with some columns replaced
 * (SQL over the source row `b` and `p`), naming every stored column so generated ones are left to
 * Postgres.
 */
async function copyRows(tx: DbOrTx, table: string, id: string, replaced: Record<string, string>) {
  const cols = await tx.execute<{ c: string }>(sql`
    select column_name as c from information_schema.columns
    where table_schema = 'public' and table_name = ${table} and is_generated = 'NEVER'
    order by ordinal_position`)
  const names = cols.rows.map((r) => r.c)
  const values = names.map((c) => replaced[c] ?? `b.${c}`)
  await tx.execute(
    sql.raw(`insert into ${table} (${names.join(', ')})
      select ${values.join(', ')} from ${table} b cross join perf_ids p
      where b.id = '${id}'`),
  )
}

const DAY = '2026-12-28'

describe.skipIf(process.env.PERF !== '1')('Spent and Bills to pay at 10,000 payments', () => {
  it('keeps the overview and Finance home within 200 ms', { timeout: 600_000 }, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const bank = await tx.execute<{ id: string }>(sql`
        select id from ledger_accounts where collection_account_id = ${w.wema}`)
      const accounts = {
        payables: await w.accountId('2100'),
        wht: await w.accountId('2310'),
        bank: bank.rows[0]?.id ?? '',
      }
      // Volume only: rows typed straight in with the guards off, all rolled back. Each copied
      // bill gets its own copy of the invoice file (a bill keeps one file of its own).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`create temp table perf_ids on commit drop as
        select g, uuidv7() as file_id, uuidv7() as bill_id
        from generate_series(1, ${OPEN_BILLS}) g`)
      const file = await tx.execute<{ id: string }>(sql`
        select invoice_file_id as id from vendor_bills where id = ${w.billId}`)
      await copyRows(tx, 'files', file.rows[0]?.id ?? '', {
        id: 'p.file_id',
        object_key: 'replace(b.object_key, b.id::text, p.file_id::text)',
      })
      await copyRows(tx, 'vendor_bills', w.billId, {
        id: 'p.bill_id',
        invoice_file_id: 'p.file_id',
        number: `'BILL-' || (100000 + p.g)`,
        invoice_number: `'PERF-' || p.g`,
        due_date: `'2026-12-10'::date + (p.g % 60)`,
      })
      await tx.execute(sql`
        with bills as (
          select id, (row_number() over (order by id))::int - 1 as k from vendor_bills
          where organization_id = ${w.org.id} and number like 'BILL-1_____'
        ), p as (
          insert into bill_payments (organization_id, entity_id, bill_id, vendor_id, paid_on,
            collection_account_id, settled, wht_amount, bank_amount, settles_rest, payee_kind,
            payee_resident, payee_has_tax_id, payee_tax_id_last4, payee_small_declared,
            payer_small_company, month_before, request_key, recorded_by_user_id)
          select ${w.org.id}, ${w.victoria.id}, bills.id, ${w.bua.id},
            ('2026-11-01'::date + (g % 58)), ${w.wema}, 1000, 20, 980, false, 'company', true,
            true, '0001', false, false, 0, uuidv7(), ${w.tunde.user.id}
          from generate_series(1, ${LEDGER_PAYMENTS}) g
          join bills on bills.k = g % ${OPEN_BILLS}
          returning id, paid_on
        ), e as (
          insert into journal_entries (organization_id, entity_id, number, entry_date,
            source_type, source_id, event, description, posted_by_user_id, line_count)
          select ${w.org.id}, ${w.victoria.id}, 100000 + row_number() over (order by p.id),
            p.paid_on, 'bill_payment', p.id, 'paid', 'Perf payment', ${w.tunde.user.id}, 3
          from p
          returning id, entry_date
        )
        insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
          account_id, debit, credit, currency, currency_amount, contact_id, collection_account_id)
        select ${w.org.id}, ${w.victoria.id}, e.id, e.entry_date, l.position, l.account_id,
          l.debit, l.credit, 'NGN', l.debit - l.credit, l.contact_id, l.bank
        from e cross join (values
          (1, ${accounts.payables}::uuid, 1000, 0, ${w.bua.id}::uuid, null::uuid),
          (2, ${accounts.bank}::uuid, 0, 980, null::uuid, ${w.wema}::uuid),
          (3, ${accounts.wht}::uuid, 0, 20, ${w.bua.id}::uuid, null::uuid)
        ) as l(position, account_id, debit, credit, contact_id, bank)`)
      await tx.execute(sql`analyze vendor_bills`)
      await tx.execute(sql`analyze bill_payments`)
      await tx.execute(sql`analyze journal_entries`)
      await tx.execute(sql`analyze journal_lines`)
      const ctx = await w.ctx(w.org.owner)

      const spent = await readSpent(ctx, {}, DAY)
      expect(spent?.count).toBeGreaterThan(4_000)
      const home = await financeHome(ctx, {}, DAY)
      expect(home.billsDue).toHaveLength(5)
      expect(home.billsDueMore).toBeGreaterThan(0)

      const spentMs = await p95(RUNS, () => readSpent(ctx, {}, DAY))
      const overviewMs = await p95(RUNS, () => financeOverview(ctx, {}, DAY))
      const homeMs = await p95(RUNS, () => financeHome(ctx, {}, DAY))
      logger.info('bill payment views perf', { spentMs, overviewMs, homeMs })
      if (process.env.PERF_OUT)
        appendFileSync(process.env.PERF_OUT, `${JSON.stringify({ spentMs, overviewMs, homeMs })}\n`)
      expect(overviewMs).toBeLessThan(PAGE_MS)
      expect(homeMs).toBeLessThan(PAGE_MS)
    }),
  )
})
