import { describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { START } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization, startBooks } from '@/test/factories'
import { financeHome } from '../home.service'
import { sentAndApproved, voidAsTunde } from './bills.approve.test-world'
import { payAs, payInput, payWorld, TOTAL } from './bills.pay.test-world'
import type { BillsWorld } from './bills.test-world'

// Finance Home's *Bills to pay* (Finance slice 9 plan §5): approved and part-paid bills due
// within 7 days of the Lagos today or overdue, by due date then what is left (largest first), up
// to 5 and how many more; Finance create only; a void waiting is left out. BILL-0001 (₦21,070,000.00)
// is due 9 Jan 2027.

const T = { timeout: 120_000 }
const DAY = '2027-01-05'

/** An approved Victoria Gardens bill to BUA with no VAT or WHT, due on `dueDate`. */
async function billDue(
  w: BillsWorld,
  tx: DbOrTx,
  n: number,
  amount: string,
  dueDate: string,
  entityId?: string,
) {
  const accountId = await w.accountId('6100')
  const { id } = await sentAndApproved(
    w,
    tx,
    w.poBill({
      ...(entityId && { entityId }),
      purchaseOrderId: null,
      invoiceNumber: `BUA-SVC-${n}`,
      invoiceTotal: amount,
      dueDate,
      lines: [
        {
          kind: 'account',
          accountId,
          description: 'Site cleaning',
          amount,
          vat: 'none',
          noVatReason: 'Exempt supply',
          whtCategory: 'none',
        },
      ],
    }),
  )
  return id
}

const home = async (ctx: ServiceContext, input = {}, day = DAY) => financeHome(ctx, input, day)

describe('Bills to pay on Finance home', () => {
  it('lists a bill once it is due within 7 days, then as overdue', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ctx = await w.ctx()
      expect((await home(ctx, {}, '2027-01-01')).billsDue).toEqual([])
      expect((await home(ctx)).billsDue).toEqual([
        {
          billId: w.billId,
          number: 'BILL-0001',
          vendorName: 'BUA Distributors Ltd',
          companyName: 'Victoria Gardens Dev. Ltd',
          dueDate: '2027-01-09',
          dueWords: 'Due 9 Jan 2027',
          overdue: false,
          outstanding: TOTAL,
        },
      ])
      expect((await home(ctx, {}, '2027-01-12')).billsDue).toEqual([
        expect.objectContaining({ dueWords: '3 days overdue', overdue: true }),
      ])
      expect((await home(ctx)).billsDueMore).toBe(0)
    }),
  )

  it(
    'reads what is left after each payment, never the bill’s total, and drops a paid bill',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await payWorld(tx)
        const ctx = await w.ctx()
        await payAs(tx, w, await payInput(w, w.billId, '10535000.00'))
        expect((await home(ctx)).billsDue).toEqual([
          expect.objectContaining({ billId: w.billId, outstanding: '10535000.00' }),
        ])
        await payAs(tx, w, await payInput(w, w.billId, '10535000.00'))
        expect((await home(ctx)).billsDue).toEqual([])
      }),
  )

  it('orders by due date then what is left, largest first, and counts the rest', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const small = await billDue(w, tx, 1, '500000.00', '2026-12-31')
      const large = await billDue(w, tx, 2, '900000.00', '2026-12-31')
      const today = await billDue(w, tx, 3, '1000.00', DAY)
      const edgeLarge = await billDue(w, tx, 4, '2000.00', '2027-01-12')
      await billDue(w, tx, 5, '1000.00', '2027-01-12')
      await billDue(w, tx, 6, '1000.00', '2027-01-13')
      const out = await home(await w.ctx())
      expect(out.billsDue?.map((r) => r.billId)).toEqual([large, small, today, w.billId, edgeLarge])
      expect(out.billsDue?.[2]).toMatchObject({ dueWords: 'Due today', overdue: false })
      // Six are due by 12 Jan; the 13 Jan one is outside the week.
      expect(out.billsDueMore).toBe(1)
    }),
  )

  it('leaves out a bill whose void is waiting for approval', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const row = await w.billRow(w.billId)
      const asked = await w.client().finance.bills.void({
        id: w.billId,
        version: row.version,
        reason: 'Typed against the wrong vendor.',
      })
      expect(asked.bill.voidWaiting).not.toBeNull()
      expect((await home(await w.ctx())).billsDue).toEqual([])
    }),
  )
})

describe('Bills to pay: who sees them and where', () => {
  it('follows ?entity= and the member’s companies', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ctx = await w.ctx()
      expect((await home(ctx, { entityId: w.victoria.id })).billsDue).toHaveLength(1)
      expect((await home(ctx, { entityId: w.parkview.id })).billsDue).toEqual([])
      const parkOnly = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const theirs = await w.ctx(parkOnly.user)
      expect(await home(theirs)).toMatchObject({ billsDue: [], billsDueMore: 0 })
      expect((await home(theirs, { entityId: w.victoria.id })).billsDue).toEqual([])
    }),
  )

  it(
    'is absent without Finance create, without vendor bills, for projects and with ?project=',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await payWorld(tx)
        const real = await w.ctx()
        expect((await home(real)).billsDue).toHaveLength(1)
        const viewer = await createMember(tx, w.org, { role: 'viewer' })
        expect(await home(await w.ctx(viewer.user))).not.toHaveProperty('billsDue')
        const noBills: ServiceContext = {
          ...real,
          features: {
            ...real.features,
            has: (k) => k !== 'finance.vendor_bills' && real.features.has(k),
          },
        }
        expect(await home(noBills)).not.toHaveProperty('billsDue')
        const site = await createMember(tx, w.org, {
          role: 'finance',
          projectIds: [w.project.id],
        })
        expect(await home(await w.ctx(site.user))).not.toHaveProperty('billsDue')
        expect(await home(real, { projectId: w.project.id })).not.toHaveProperty('billsDueMore')
      }),
  )

  it('never shows another organization’s bills', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const other = await createOrganization(tx)
      const theirs = await contextFor(tx, other.owner, other)
      expect(await home(theirs)).toMatchObject({ billsDue: [], billsDueMore: 0 })
      expect(await home(theirs, { entityId: w.victoria.id })).toMatchObject({ billsDue: [] })
      // Ours still sees it.
      expect((await home(await w.ctx())).billsDue).toHaveLength(1)
    }),
  )
})

describe('a payment in the bill’s history', () => {
  it('reads as a payment recorded, by whom, with the amount settled', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await payAs(tx, w, await payInput(w, w.billId, '10535000.00'))
      const bill = await w.client().finance.bills.get({ id: w.billId })
      expect(bill.history.map((e) => e.kind)).toEqual([
        'created',
        'sent',
        'approved',
        'payment_recorded',
      ])
      expect(bill.history.at(-1)).toMatchObject({
        kind: 'payment_recorded',
        by: 'Tunde Bakare',
        note: null,
        amount: '10535000.00',
      })
    }),
  )
})

const ids = async (ctx: ServiceContext, day: string, input = {}) =>
  (await home(ctx, input, day)).billsDue?.map((r) => r.billId)

describe('Bills to pay: the window’s edges', () => {
  it('takes a bill 7 days out and leaves one 8 days out, over a leap day', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const leap = await billDue(w, tx, 1, '1000.00', '2028-02-29')
      const ctx = await w.ctx()
      // BILL-0001 (due Jan 2027) is long overdue by then and leads.
      expect(await ids(ctx, '2028-02-21')).toEqual([w.billId])
      expect(await ids(ctx, '2028-02-22')).toEqual([w.billId, leap])
      expect((await home(ctx, {}, '2028-03-01')).billsDue?.[1]).toMatchObject({
        dueWords: '1 day overdue',
        overdue: true,
      })
    }),
  )

  it('turns the day over at midnight in Lagos, not in UTC', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const at = async (instant: string) => {
        vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) })
        try {
          return (await w.client().finance.home({})).billsDue
        } finally {
          vi.useRealTimers()
        }
      }
      // Due 9 Jan: it enters the week at 00:00 on 2 Jan and is overdue from 00:00 on 10 Jan.
      expect(await at('2027-01-01T22:59:59Z')).toEqual([])
      expect(await at('2027-01-01T23:00:00Z')).toHaveLength(1)
      expect(await at('2027-01-09T22:59:59Z')).toMatchObject([
        { dueWords: 'Due today', overdue: false },
      ])
      expect(await at('2027-01-09T23:00:00Z')).toMatchObject([
        { dueWords: '1 day overdue', overdue: true },
      ])
    }),
  )

  it('puts the oldest overdue first whatever its size, and counts none over at five', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const older = await billDue(w, tx, 1, '100.00', '2026-12-15')
      const newer = await billDue(w, tx, 2, '900000.00', '2026-12-16')
      const third = await billDue(w, tx, 3, '1000.00', '2027-01-10')
      const fourth = await billDue(w, tx, 4, '1000.00', '2027-01-11')
      const ctx = await w.ctx()
      expect(await ids(ctx, DAY)).toEqual([older, newer, w.billId, third, fourth])
      expect((await home(ctx)).billsDueMore).toBe(0)
    }),
  )
})

describe('Bills to pay: which bills and whose', () => {
  it('leaves out drafts and bills still waiting for approval', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const draft = async (n: number) => {
        const file = await w.invoiceFile()
        return w.client().finance.bills.create({
          ...w.poBill({
            purchaseOrderId: null,
            invoiceNumber: `BUA-D-${n}`,
            invoiceTotal: '1000.00',
            dueDate: DAY,
            lines: [
              {
                kind: 'account',
                accountId: await w.accountId('6100'),
                description: 'Site cleaning',
                amount: '1000.00',
                vat: 'none',
                noVatReason: 'Exempt supply',
                whtCategory: 'none',
              },
            ],
          }),
          invoiceFileId: file.id,
        })
      }
      await draft(1)
      const sent = await draft(2)
      await w
        .client()
        .finance.bills.send({ id: sent.id, version: sent.version, reason: 'Cleaning done.' })
      expect(await ids(await w.ctx(), DAY)).toEqual([w.billId])
    }),
  )

  it('brings a bill back when its void is rejected, and drops it once voided', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const row = await w.billRow(w.billId)
      const asked = await w.client().finance.bills.void({
        id: w.billId,
        version: row.version,
        reason: 'Typed against the wrong vendor.',
      })
      const requestId = asked.bill.voidWaiting?.requestId ?? ''
      await w
        .client(w.org.owner)
        .approvals.decide({ requestId, decision: 'reject', comment: 'It is right.' })
      expect(await ids(await w.ctx(), DAY)).toEqual([w.billId])
      await voidAsTunde(w, tx, w.billId, 'Typed against the wrong vendor.')
      expect(await ids(await w.ctx(), DAY)).toEqual([])
    }),
  )

  it('does not count a bill with a void waiting among the rest', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      for (const n of [1, 2, 3, 4, 5]) await billDue(w, tx, n, '1000.00', DAY)
      const ctx = await w.ctx()
      expect((await home(ctx)).billsDueMore).toBe(1)
      const row = await w.billRow(w.billId)
      await w.client().finance.bills.void({
        id: w.billId,
        version: row.version,
        reason: 'Typed against the wrong vendor.',
      })
      expect((await home(ctx)).billsDue).toHaveLength(5)
      expect((await home(ctx)).billsDueMore).toBe(0)
    }),
  )

  it('lists two companies’ bills, narrowed by ?entity= and the member’s companies', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: START })
      const park = await billDue(w, tx, 1, '5000.00', '2027-01-06', w.parkview.id)
      const ctx = await w.ctx()
      expect((await home(ctx)).billsDue?.map((r) => [r.billId, r.companyName])).toEqual([
        [park, 'Parkview Homes Ltd'],
        [w.billId, 'Victoria Gardens Dev. Ltd'],
      ])
      expect(await ids(ctx, DAY, { entityId: w.parkview.id })).toEqual([park])
      expect(await ids(ctx, DAY, { entityId: w.victoria.id })).toEqual([w.billId])
      const parkOnly = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const theirs = await w.ctx(parkOnly.user)
      expect(await ids(theirs, DAY)).toEqual([park])
      expect((await home(theirs)).billsDueMore).toBe(0)
    }),
  )

  it('shows the owner and an admin the queue', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const admin = await createMember(tx, w.org, { role: 'admin' })
      expect((await home(await w.ctx(w.org.owner))).billsDue).toHaveLength(1)
      expect((await home(await w.ctx(admin.user))).billsDue).toHaveLength(1)
    }),
  )
})

describe('part payments in the bill’s history', () => {
  it('lists each payment with its own settled amount, in order', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await payAs(tx, w, await payInput(w, w.billId, '10000000.01'))
      await payAs(tx, w, await payInput(w, w.billId, '11069999.99'))
      const bill = await w.client().finance.bills.get({ id: w.billId })
      const paid = bill.history.filter((e) => e.kind === 'payment_recorded')
      expect(paid.map((e) => e.amount)).toEqual(['10000000.01', '11069999.99'])
      expect((await home(await w.ctx())).billsDue).toEqual([])
    }),
  )
})
