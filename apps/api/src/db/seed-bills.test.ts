import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { payPreview, payStart } from '@/modules/finance/bills/pay-read'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember } from '@/test/factories'
import { seedBills } from './seed-bills'
import { seedBooks } from './seed-books'
import { seedCosts } from './seed-costs'
import { seedLedger } from './seed-ledger'
import { seedProcurement } from './seed-procurement'
import { seedPurchasing } from './seed-purchasing'
import { threadWorld } from './seed-thread.test-world'

// The golden thread's bills (seed-bills.ts, Finance slice 8 plan §9 "Seed"): two runs give one
// approved BILL-0001 for PO-0007 and one BILL-0002 waiting for Aisha; BILL-0001's entry exists
// once; 2120 for BUA and Victoria Gardens Phase 2 is nil; Lagos Roofing Co. has its TIN; the two
// bills checks are done for December.

// Pinned to late December, as the seed runs in the plan (today 28 Dec): the history POs'
// deliveries are then under 60 days old at 31 Dec, as in the seeded app.
const EVENING = new Date('2026-12-27T20:00:00Z')
const TODAY = '2026-12-27'

describe('seedBills', { timeout: 300_000 }, () => {
  it('records BILL-0001 approved and BILL-0002 waiting, once', () =>
    withRollback(async (tx) => {
      const w = await threadWorld(tx)
      const vg = await tx.execute<{ id: string }>(sql`select id from projects
        where organization_id = ${w.org.id} and name = 'Victoria Gardens Phase 2'`)
      const halima = await createMember(tx, w.org, {
        role: 'project_manager',
        name: 'Halima Yusuf',
        projectIds: [vg.rows[0]?.id ?? ''],
      })
      const base = { organizationId: w.org.id, storage: w.storage, now: EVENING }
      await seedCosts(tx, { ...base, kunle: w.kunle.user, owner: w.org.owner })
      await seedProcurement(tx, { ...base, kunle: w.kunle.user })
      await seedPurchasing(tx, {
        ...base,
        kunle: w.kunle.user,
        halima: halima.user,
        aisha: w.aisha.user,
        owner: w.org.owner,
      })
      await seedLedger(tx, { organizationId: w.org.id, owner: w.org.owner })
      await seedBooks(tx, {
        organizationId: w.org.id,
        aisha: w.aisha.user,
        owner: w.org.owner,
        storage: w.storage,
        // The books start before the pinned day, not the clock's month-end before today.
        today: TODAY,
      })
      const input = {
        organizationId: w.org.id,
        olumide: w.org.owner,
        aisha: w.aisha.user,
        storage: w.storage,
        today: TODAY,
      }
      expect(await seedBills(tx, input)).toEqual({ approved: 1, waiting: 1 })
      // A second run writes nothing: no bill, request, invoice file or audit row more.
      const written = async () =>
        (
          await tx.execute<Record<string, number>>(sql`select
            (select count(*)::int from vendor_bills where organization_id = ${w.org.id}) as bills,
            (select count(*)::int from approval_requests where organization_id = ${w.org.id}
              and action_key = 'finance.bill.approve') as requests,
            (select count(*)::int from files where organization_id = ${w.org.id}
              and purpose = 'vendor_invoice') as files,
            (select count(*)::int from audit_events where organization_id = ${w.org.id}) as audits`)
        ).rows[0]
      const first = await written()
      expect(first).toMatchObject({ bills: 2, requests: 2, files: 2 })
      expect(await seedBills(tx, input)).toEqual({ approved: 1, waiting: 1 })
      expect(await written()).toEqual(first)

      const bills = await tx.execute<{
        number: string
        vendor: string
        status: string
        total: string
        approved_by: string | null
        due_date: string
      }>(sql`
        select b.number, c.name as vendor, b.status::text, b.total::text,
          b.approved_by_user_id as approved_by, b.due_date::text
        from vendor_bills b join contacts c on c.id = b.vendor_id
        where b.organization_id = ${w.org.id} order by b.number`)
      expect(bills.rows).toEqual([
        {
          number: 'BILL-0001',
          vendor: 'BUA Distributors Ltd',
          status: 'approved',
          total: '21070000.00',
          approved_by: w.aisha.user.id,
          due_date: '2027-01-26',
        },
        {
          number: 'BILL-0002',
          vendor: 'Lagos Roofing Co.',
          status: 'waiting',
          total: '26875000.00',
          approved_by: null,
          due_date: '2027-01-26',
        },
      ])
      const entries = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from journal_entries
        where organization_id = ${w.org.id} and source_type = 'vendor_bill'`)
      expect(entries.rows[0]?.n).toBe(1)
      const grni = await tx.execute<{ net: string | null }>(sql`
        select (sum(l.credit) - sum(l.debit))::text as net from journal_lines l
        join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
        join contacts c on c.organization_id = l.organization_id and c.id = l.contact_id
        join projects p on p.organization_id = l.organization_id and p.id = l.project_id
        where l.organization_id = ${w.org.id} and a.code = '2120'
          and c.name = 'BUA Distributors Ltd' and p.name = 'Victoria Gardens Phase 2'
          and l.entry_id in (select e.id from journal_entries e
            where e.organization_id = ${w.org.id} and (e.source_type = 'vendor_bill'
              or e.source_id in (select g.id from goods_receipts g
                join purchase_orders o on o.id = g.purchase_order_id
                where o.reference = 'PO-0007')))`)
      expect(grni.rows[0]?.net).toBe('0.00')
      const tin = await tx.execute<{ tin: string | null }>(sql`select tin from contacts
        where organization_id = ${w.org.id} and name = 'Lagos Roofing Co.'`)
      expect(tin.rows[0]?.tin).toBe('31298845-0001')

      const victoria = await tx.execute<{ id: string }>(sql`select id from entities
        where organization_id = ${w.org.id} and name = 'Victoria Gardens Dev. Ltd'`)
      const list = await closeChecklistOf(await contextFor(tx, w.org.owner, w.org), {
        entityId: victoria.rows[0]?.id ?? '',
        through: '2026-12-31',
      })
      expect(list.items.find((i) => i.key === 'trade_payables')).toMatchObject({ state: 'done' })
      expect(list.items.find((i) => i.key === 'goods_unbilled')).toMatchObject({ state: 'done' })
      expect(list.waiting).toContainEqual(
        expect.objectContaining({
          kind: 'bill',
          description: 'Bill BILL-0002 · Lagos Roofing Co.',
        }),
      )

      // Finance slice 9: no small-company flags are seeded (decision 0083), and once Aisha
      // approves BILL-0002 both bills are payable. Golden step 16: paying BILL-0002 in full keeps
      // back 2% on ₦25,000,000.00 of work, ₦500,000.00, and ₦26,375,000.00 leaves the bank.
      const flags = await tx.execute<{ n: number }>(sql`select
        (select count(*)::int from books_settings where organization_id = ${w.org.id}
          and wht_small_company) +
        (select count(*)::int from vendor_profiles where organization_id = ${w.org.id}
          and small_business) as n`)
      expect(flags.rows[0]?.n).toBe(0)
      const ids = await tx.execute<{ id: string; number: string; request: string | null }>(sql`
        select id, number, approval_request_id as request from vendor_bills
        where organization_id = ${w.org.id} order by number`)
      const [one, two] = ids.rows
      const aisha = await contextFor(tx, w.aisha.user, w.org, w.storage)
      await decide(aisha, { requestId: two?.request ?? '', decision: 'approve' }, approvalPlugins())
      await settle(tx)
      for (const bill of [one, two]) {
        const start = await payStart(aisha, bill?.id ?? '', TODAY)
        expect({ bill: bill?.number, blocked: start.blocked }).toEqual({
          bill: bill?.number,
          blocked: null,
        })
      }
      const start = await payStart(aisha, two?.id ?? '', TODAY)
      const preview = await payPreview(
        aisha,
        { billId: start.billId, version: start.version, settle: start.outstanding, paidOn: TODAY },
        TODAY,
      )
      expect(start.outstanding).toBe('26875000.00')
      expect(preview).toMatchObject({ wht: '500000.00', bank: '26375000.00', refusal: null })
      expect(preview.lines).toEqual([
        expect.objectContaining({ rate: '2.0000', doubled: false, amount: '500000.00' }),
      ])
    }))
})
