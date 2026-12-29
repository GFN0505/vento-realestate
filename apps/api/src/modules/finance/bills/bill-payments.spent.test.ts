import { Decimal } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { cr, dr, START, settle, writeEntry } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createMember,
  createOrganization,
  startBooks,
  type TestOrg,
} from '@/test/factories'
import { financeOverview } from '../overview.service'
import { sentAndApproved } from './bills.approve.test-world'
import { payAs, payInput, payWorld, TOTAL } from './bills.pay.test-world'
import type { BillsWorld } from './bills.test-world'

// The overview's Spent tile (Finance slice 9 plan §5, decision 0072): cash out on bills read from
// the ledger, per company. BILL-0001 paid in full on 20 Dec sends ₦20,678,000.00 from Wema and
// keeps back ₦392,000.00 WHT. A reversal (PR 3) is written by hand here, dated in a later month
// than the approval's own Lagos day could be, to prove it comes off in its own month; a manual
// journal on the bank never counts.

const T = { timeout: 120_000 }
const DEC = '2026-12-28'
const JAN = '2027-01-05'

type Line = {
  account_id: string
  debit: string
  credit: string
  contact_id: string | null
  collection_account_id: string | null
}

/**
 * Reverses the payment on `on` as PR 3's approval would, by hand: the mirror of its `paid` entry
 * (written with the guards off, as the approval's own date can't be set), then its link, the
 * reversal row and the bill's status with the guards on, so 0113 checks them all at commit.
 */
async function reverseInLedger(tx: DbOrTx, org: TestOrg, paymentId: string, on: string) {
  const entry = await tx.execute<{ id: string; entity_id: string }>(sql`
    select id, entity_id from journal_entries where organization_id = ${org.id}
      and source_type = 'bill_payment' and source_id = ${paymentId} and event = 'paid'`)
  const paid = entry.rows[0]
  if (!paid) throw new Error('no paid entry')
  const lines = await tx.execute<Line>(sql`
    select account_id, debit::text, credit::text, contact_id, collection_account_id
    from journal_lines where organization_id = ${org.id} and entry_id = ${paid.id}
    order by position`)
  await tx.execute(sql`set local session_replication_role = replica`)
  const mirror = await writeEntry(tx, org, {
    entityId: paid.entity_id,
    entryDate: on,
    sourceType: 'bill_payment',
    sourceId: paymentId,
    event: 'reversed',
    reverses: paid.id,
    lines: lines.rows.map((l) => {
      const more = { contactId: l.contact_id, collectionAccountId: l.collection_account_id }
      return new Decimal(l.debit).gt(0)
        ? cr(l.account_id, l.debit, more)
        : dr(l.account_id, l.credit, more)
    }),
  })
  await tx.execute(sql`set local session_replication_role = origin`)
  await tx.execute(sql`
    insert into posting_links (organization_id, entity_id, source_type, source_id, event, outcome,
      entry_id)
    values (${org.id}, ${paid.entity_id}, 'bill_payment', ${paymentId}, 'reversed', 'posted',
      ${mirror.id})`)
  await tx.execute(sql`
    insert into bill_payment_reversals (organization_id, entity_id, payment_id, bill_id, reason,
      reversed_on, approval_request_id, asked_by_user_id, reversed_by_user_id)
    select p.organization_id, p.entity_id, p.id, p.bill_id, 'Paid against the wrong bill.', ${on},
      (select q.id from approval_requests q where q.organization_id = p.organization_id limit 1),
      p.recorded_by_user_id, ${org.owner.id}
    from bill_payments p where p.organization_id = ${org.id} and p.id = ${paymentId}`)
  await tx.execute(sql`
    update vendor_bills b set version = b.version + 1, status = case
      when exists (select 1 from bill_payments x where x.bill_id = b.id
        and not exists (select 1 from bill_payment_reversals r where r.payment_id = x.id))
      then 'part_paid'::text else 'approved' end::vendor_bill_status
    where b.id = (select bill_id from bill_payments where id = ${paymentId})`)
  await settle(tx)
}

async function bankChild(tx: DbOrTx, collectionAccountId: string) {
  const r = await tx.execute<{ id: string }>(sql`
    select id from ledger_accounts where collection_account_id = ${collectionAccountId}`)
  const id = r.rows[0]?.id
  if (!id) throw new Error('no bank child')
  return id
}

describe('Spent on the overview', () => {
  it('reads this month and last from the ledger: bank credits, WHT beneath, per company', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ctx = await w.ctx(w.org.owner)
      expect((await financeOverview(ctx, {}, DEC)).spent).toEqual({
        amountNgn: '0.00',
        lastMonthNgn: '0.00',
        count: 0,
        whtNgn: '0.00',
        perCompany: [],
      })
      await payAs(tx, w, await payInput(w, w.billId, TOTAL))
      expect((await financeOverview(ctx, {}, DEC)).spent).toEqual({
        amountNgn: '20678000.00',
        lastMonthNgn: '0.00',
        count: 1,
        whtNgn: '392000.00',
        perCompany: [
          { entityId: w.victoria.id, name: 'Victoria Gardens Dev. Ltd', amountNgn: '20678000.00' },
        ],
      })
      // In January, December's payment is last month's.
      expect((await financeOverview(ctx, {}, JAN)).spent).toEqual({
        amountNgn: '0.00',
        lastMonthNgn: '20678000.00',
        count: 0,
        whtNgn: '0.00',
        perCompany: [],
      })
    }),
  )

  it('adds part payments and leaves out a manual journal on the bank', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await payAs(tx, w, await payInput(w, w.billId, '10535000.00'))
      await payAs(tx, w, await payInput(w, w.billId, '10535000.00'))
      const wema = await bankChild(tx, w.wema)
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: '2026-12-21',
        lines: [
          dr(await w.accountId('6100'), '1000.00'),
          cr(wema, '1000.00', { collectionAccountId: w.wema }),
        ],
      })
      const spent = (await financeOverview(await w.ctx(w.org.owner), {}, DEC)).spent
      // ₦9,800,000.00 base each at 2%: ₦196,000.00 kept back twice.
      expect(spent).toMatchObject({ amountNgn: '20678000.00', count: 2, whtNgn: '392000.00' })
    }),
  )

  it('takes a reversed payment off in the reversal’s month, and out of the count', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const out = await payAs(tx, w, await payInput(w, w.billId, TOTAL))
      await reverseInLedger(tx, w.org, out.paymentId, '2027-01-03')
      const ctx = await w.ctx(w.org.owner)
      expect((await financeOverview(ctx, {}, JAN)).spent).toEqual({
        amountNgn: '-20678000.00',
        lastMonthNgn: '20678000.00',
        count: 0,
        whtNgn: '-392000.00',
        perCompany: [
          { entityId: w.victoria.id, name: 'Victoria Gardens Dev. Ltd', amountNgn: '-20678000.00' },
        ],
      })
      // December's figure stands (the mirror is January's), but the payment is no longer live.
      expect((await financeOverview(ctx, {}, DEC)).spent).toMatchObject({
        amountNgn: '20678000.00',
        count: 0,
      })
    }),
  )
})

/** A ₦5,000,000.00 Parkview bill to BUA with no VAT and no WHT (site cleaning). */
function parkviewBill(w: BillsWorld, accountId: string) {
  return w.poBill({
    entityId: w.parkview.id,
    purchaseOrderId: null,
    invoiceNumber: 'BUA-INV-PV-01',
    invoiceTotal: '5000000.00',
    lines: [
      {
        kind: 'account',
        accountId,
        description: 'Site cleaning',
        amount: '5000000.00',
        vat: 'none',
        noVatReason: 'Exempt supply',
        whtCategory: 'none',
      },
    ],
  })
}

describe('Spent: companies and who sees it', () => {
  /** The pay world with Parkview started and ₦5,000,000.00 paid from Access on 21 Dec. */
  async function twoCompanies(tx: DbOrTx) {
    const w = await payWorld(tx)
    await payAs(tx, w, await payInput(w, w.billId, TOTAL))
    await startBooks(tx, w.org, w.parkview.id, { startOn: START })
    const { id } = await sentAndApproved(w, tx, parkviewBill(w, await w.accountId('6100')))
    await payAs(
      tx,
      w,
      await payInput(w, id, '5000000.00', { paidOn: '2026-12-21', collectionAccountId: w.access }),
      '2026-12-21',
    )
    return w
  }

  it('lists each company largest first, and none under ?entity=', T, () =>
    withRollback(async (tx) => {
      const w = await twoCompanies(tx)
      const ctx = await w.ctx(w.org.owner)
      expect((await financeOverview(ctx, {}, DEC)).spent).toEqual({
        amountNgn: '25678000.00',
        lastMonthNgn: '0.00',
        count: 2,
        whtNgn: '392000.00',
        perCompany: [
          { entityId: w.victoria.id, name: 'Victoria Gardens Dev. Ltd', amountNgn: '20678000.00' },
          { entityId: w.parkview.id, name: 'Parkview Homes Ltd', amountNgn: '5000000.00' },
        ],
      })
      expect((await financeOverview(ctx, { entityId: w.parkview.id }, DEC)).spent).toEqual({
        amountNgn: '5000000.00',
        lastMonthNgn: '0.00',
        count: 1,
        whtNgn: '0.00',
        perCompany: [],
      })
    }),
  )

  it('shows a member limited to a company only that company’s', T, () =>
    withRollback(async (tx) => {
      const w = await twoCompanies(tx)
      const parkOnly = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const ctx = await w.ctx(parkOnly.user)
      expect((await financeOverview(ctx, {}, DEC)).spent).toMatchObject({
        amountNgn: '5000000.00',
        count: 1,
        perCompany: [{ entityId: w.parkview.id, amountNgn: '5000000.00' }],
      })
      // Victoria Gardens asked for by name is outside their companies: nothing started, no tile.
      expect((await financeOverview(ctx, { entityId: w.victoria.id }, DEC)).spent).toBeUndefined()
    }),
  )

  it('is left out before any company in scope has started its books', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ctx = await w.ctx(w.org.owner)
      // Parkview hasn't started.
      expect((await financeOverview(ctx, { entityId: w.parkview.id }, DEC)).spent).toBeUndefined()
    }),
  )

  it(
    'is left out without vendor bills, without the ledger and for a project-limited member',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await payWorld(tx)
        await payAs(tx, w, await payInput(w, w.billId, TOTAL))
        const real = await w.ctx(w.org.owner)
        const without = (key: string): ServiceContext => ({
          ...real,
          features: { ...real.features, has: (k) => k !== key && real.features.has(k) },
        })
        expect((await financeOverview(real, {}, DEC)).spent).toBeDefined()
        expect(
          (await financeOverview(without('finance.vendor_bills'), {}, DEC)).spent,
        ).toBeUndefined()
        expect((await financeOverview(without('finance.ledger'), {}, DEC)).spent).toBeUndefined()
        const site = await createMember(tx, w.org, {
          role: 'finance',
          projectIds: [w.project.id],
        })
        expect((await financeOverview(await w.ctx(site.user), {}, DEC)).spent).toBeUndefined()
      }),
  )

  it('never counts another organization’s payments', T, () =>
    withRollback(async (tx) => {
      const w = await twoCompanies(tx)
      const other = await createOrganization(tx)
      const company = await createEntity(tx, other, { name: 'Other Homes Ltd' })
      await startBooks(tx, other, company.id, { startOn: START })
      const theirs = await contextFor(tx, other.owner, other)
      expect((await financeOverview(theirs, {}, DEC)).spent).toEqual({
        amountNgn: '0.00',
        lastMonthNgn: '0.00',
        count: 0,
        whtNgn: '0.00',
        perCompany: [],
      })
      // Our company's id from their organization: not theirs, so nothing has started there.
      expect(
        (await financeOverview(theirs, { entityId: w.victoria.id }, DEC)).spent,
      ).toBeUndefined()
    }),
  )
})

/** A ₦1,000,000.00 bill for Ade Okafor, resident in Ogun with no tax ID: state WHT, doubled. */
async function ogunBill(w: BillsWorld, tx: DbOrTx) {
  await tx.execute(sql`update vendor_profiles set tax_state = 'Ogun'
    where organization_id = ${w.org.id} and contact_id = ${w.roofer.id}`)
  const { id } = await sentAndApproved(
    w,
    tx,
    w.poBill({
      vendorId: w.roofer.id,
      purchaseOrderId: null,
      invoiceNumber: 'ADE-001',
      invoiceTotal: '1000000.00',
      lines: [
        {
          kind: 'account',
          accountId: await w.accountId('6100'),
          description: 'Roof repairs, Block A',
          amount: '1000000.00',
          vat: 'none',
          noVatReason: 'Not VAT registered',
          whtCategory: 'building_construction',
        },
      ],
    }),
  )
  return id
}

describe('Spent: the Lagos month’s edges', () => {
  /** Half of BILL-0001 paid on 31 Dec, the other half on 1 Jan. */
  async function acrossTheYear(tx: DbOrTx) {
    const w = await payWorld(tx)
    for (const paidOn of ['2026-12-31', '2027-01-01']) {
      const input = await payInput(w, w.billId, '10535000.00', { paidOn })
      await payAs(tx, w, input, '2027-01-01')
    }
    return w
  }

  it('puts 31 December in December and 1 January in January', T, () =>
    withRollback(async (tx) => {
      const w = await acrossTheYear(tx)
      const ctx = await w.ctx(w.org.owner)
      const spentOn = async (day: string) => (await financeOverview(ctx, {}, day)).spent
      const half = '10339000.00'
      expect(await spentOn('2026-12-31')).toMatchObject({ amountNgn: half, count: 1 })
      expect(await spentOn('2027-01-01')).toMatchObject({
        amountNgn: half,
        lastMonthNgn: half,
        count: 1,
        whtNgn: '196000.00',
      })
      expect(await spentOn('2027-02-05')).toMatchObject({
        amountNgn: '0.00',
        lastMonthNgn: half,
        count: 0,
      })
    }),
  )

  it('turns the month over at midnight in Lagos, not in UTC', T, () =>
    withRollback(async (tx) => {
      const w = await acrossTheYear(tx)
      const read = async (instant: string) => {
        vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) })
        try {
          return await w.client(w.org.owner).finance.overview({})
        } finally {
          vi.useRealTimers()
        }
      }
      // 23:59 on 31 Dec in Lagos, then 00:00 on 1 Jan (still 31 Dec in UTC).
      const before = await read('2026-12-31T22:59:59Z')
      expect(before.asOf).toBe('2026-12-31')
      expect(before.spent).toMatchObject({ lastMonthNgn: '0.00', count: 1 })
      const after = await read('2026-12-31T23:00:00Z')
      expect(after.asOf).toBe('2027-01-01')
      expect(after.spent).toMatchObject({ lastMonthNgn: '10339000.00', count: 1 })
    }),
  )
})

describe('Spent: signs and WHT', () => {
  it('nets below zero when a month reverses more than it pays, keeping the live count', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const big = await payAs(tx, w, await payInput(w, w.billId, '15000000.00'))
      const later = await payInput(w, w.billId, '6070000.00', { paidOn: '2027-01-02' })
      await payAs(tx, w, later, JAN)
      await reverseInLedger(tx, w.org, big.paymentId, '2027-01-03')
      // Bank 5,957,069.77 paid less 14,720,930.23 reversed; WHT 112,930.23 less 279,069.77.
      expect((await financeOverview(await w.ctx(w.org.owner), {}, JAN)).spent).toMatchObject({
        amountNgn: '-8763860.46',
        lastMonthNgn: '14720930.23',
        count: 1,
        whtNgn: '-166139.54',
        perCompany: [{ entityId: w.victoria.id, amountNgn: '-8763860.46' }],
      })
    }),
  )

  it('lists no company whose payment was reversed in the month it was paid', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const out = await payAs(tx, w, await payInput(w, w.billId, TOTAL))
      await reverseInLedger(tx, w.org, out.paymentId, '2026-12-22')
      expect((await financeOverview(await w.ctx(w.org.owner), {}, DEC)).spent).toEqual({
        amountNgn: '0.00',
        lastMonthNgn: '0.00',
        count: 0,
        whtNgn: '0.00',
        perCompany: [],
      })
    }),
  )

  it('counts a state’s WHT beneath, to the kobo beside the NRS’s', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const id = await ogunBill(w, tx)
      await payAs(tx, w, await payInput(w, id, '1000000.00'))
      const ctx = await w.ctx(w.org.owner)
      expect((await financeOverview(ctx, {}, DEC)).spent).toMatchObject({
        amountNgn: '960000.00',
        whtNgn: '40000.00',
      })
      await payAs(tx, w, await payInput(w, w.billId, TOTAL))
      expect((await financeOverview(ctx, {}, DEC)).spent).toMatchObject({
        amountNgn: '21638000.00',
        whtNgn: '432000.00',
      })
    }),
  )

  it('leaves a WHT remittance journal out of both the cash and the WHT figures', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await payAs(tx, w, await payInput(w, w.billId, TOTAL))
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: '2026-12-21',
        lines: [
          dr(await w.accountId('2310'), '392000.00', { contactId: w.bua.id }),
          cr(await bankChild(tx, w.wema), '392000.00', { collectionAccountId: w.wema }),
        ],
      })
      expect((await financeOverview(await w.ctx(w.org.owner), {}, DEC)).spent).toMatchObject({
        amountNgn: '20678000.00',
        whtNgn: '392000.00',
      })
    }),
  )

  it('shows a viewer the tile', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await payAs(tx, w, await payInput(w, w.billId, TOTAL))
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const out = await w.client(viewer.user).finance.overview({})
      expect(out.spent).toBeDefined()
    }),
  )
})
