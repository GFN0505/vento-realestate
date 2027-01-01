import type { RefundDueRow } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  billQueueRows,
  cashTileWords,
  collectedTileWords,
  financeQueueRows,
  refundQueueRows,
  unmatchedQueueRow,
  whtQueueRows,
} from './finance-home-words'

const femi: RefundDueRow = {
  refundId: '01a29092-0000-7000-8000-000000000001',
  subscriptionId: '01a29092-0000-7000-8000-000000000002',
  subscriptionNumber: 'SUB-0098',
  buyerName: 'Femi Adebayo',
  unitNumber: 'C-12',
  projectName: 'Lekki Pearl',
  currency: 'NGN',
  due: '23800000.00',
  outstanding: '13800000.00',
  recordedOn: '2026-11-20',
}

describe('Finance home words', () => {
  it('reads Collected this month with the share of what fell due', () => {
    expect(
      collectedTileWords({
        amountNgn: '184000000.00',
        count: 41,
        dueThisMonthNgn: '224000000.00',
        paidOfDuePercent: 82,
      }),
    ).toEqual({ value: '₦184m', detail: '82% of what fell due' })
    expect(
      collectedTileWords({
        amountNgn: '0.00',
        count: 0,
        dueThisMonthNgn: '0.00',
        paidOfDuePercent: null,
      }).detail,
    ).toBe('No receipts yet')
    expect(
      collectedTileWords({
        amountNgn: '5000000.00',
        count: 2,
        dueThisMonthNgn: '0.00',
        paidOfDuePercent: null,
      }).detail,
    ).toBe('Nothing fell due this month')
  })

  it('names a part-paid refund with what is left of what is due, late from 30 days', () => {
    const [row] = refundQueueRows([femi], new Date('2026-12-20T10:00:00Z'))
    expect(row).toMatchObject({
      subscriptionId: femi.subscriptionId,
      title: 'Refund due · SUB-0098',
      meta: '₦13,800,000.00 left of ₦23,800,000.00 · Femi Adebayo · Lekki Pearl C-12',
      due: { text: 'Ended 20 Nov', tone: 'rose' },
      action: 'Record refund payment',
    })
  })

  it('shows the whole refund when nothing is paid yet, amber while it is young', () => {
    const fresh = {
      ...femi,
      outstanding: femi.due,
      currency: 'GBP' as const,
      recordedOn: '2026-12-15',
    }
    const [row] = refundQueueRows([fresh], new Date('2026-12-20T10:00:00Z'))
    expect(row?.meta).toBe('£23,800,000.00 to refund · Femi Adebayo · Lekki Pearl C-12')
    expect(row?.due).toEqual({ text: 'Ended 15 Dec', tone: 'amber' })
  })

  it('compares amounts as decimals, not as text', () => {
    const [row] = refundQueueRows([{ ...femi, due: '23800000.00', outstanding: '23800000.0' }])
    expect(row?.meta).toBe('₦23,800,000.00 to refund · Femi Adebayo · Lekki Pearl C-12')
  })
})

describe('Cash, all companies', () => {
  const none = { project: false, projectLimited: false }
  it('shows the cash with its accounts and foreign money at booked rates', () => {
    expect(
      cashTileWords(
        {
          amountNgn: '1270000000.00',
          accounts: 4,
          byCurrency: [
            { currency: 'GBP', amount: '168450.00', revaluedOn: null, laterBooked: false },
          ],
          byEntity: [],
          notStarted: [],
          unfinished: [],
        },
        none,
      ),
    ).toEqual({
      value: '₦1.27bn',
      detail: '4 accounts · £168,450.00 at booked rates',
      warning: null,
      showAllProjects: false,
    })
  })

  const cash = {
    amountNgn: '150000000.00',
    accounts: 1,
    byCurrency: [],
    byEntity: [],
    notStarted: [],
    unfinished: [],
  }
  const company = (name: string, i: number) => ({ entityId: `0190-${i}`, name })

  it('names the companies not in it, and a stopped company in amber', () => {
    const notStarted = ['Ikoyi', 'Lekki', 'Epe'].map(company)
    expect(cashTileWords({ ...cash, notStarted }, none).detail).toBe(
      '1 account · 3 companies not started',
    )
    expect(cashTileWords({ ...cash, notStarted: notStarted.slice(0, 1) }, none).detail).toBe(
      '1 account · Ikoyi not started',
    )
    const stopped = {
      ...company('Victoria Gardens Dev. Ltd', 9),
      state: 'stopped' as const,
      done: 3,
      total: 10,
    }
    expect(cashTileWords({ ...cash, unfinished: [stopped] }, none).warning).toBe(
      'Posting stopped for Victoria Gardens Dev. Ltd',
    )
    expect(
      cashTileWords({ ...cash, unfinished: [{ ...stopped, state: 'posting' }] }, none).warning,
    ).toBeNull()
  })

  it('says why there is no figure: a project picked, access by project, or books not started', () => {
    expect(cashTileWords(undefined, { ...none, project: true })).toMatchObject({
      detail: 'Cash is per company.',
      showAllProjects: true,
    })
    expect(cashTileWords(undefined, { ...none, projectLimited: true }).detail).toBe(
      'Cash is per company. Your access is by project.',
    )
    expect(cashTileWords(undefined, none)).toEqual({
      value: '—',
      detail: 'Shows once the books start',
      warning: null,
      showAllProjects: false,
    })
  })
})

describe('Bills to pay in the queue', () => {
  const bill = {
    billId: '01a29092-0000-7000-8000-000000000011',
    number: 'BILL-0002',
    vendorName: 'Lagos Roofing Co.',
    companyName: 'Victoria Gardens Dev. Ltd',
    dueDate: '2027-01-09',
    dueWords: 'Due 9 Jan 2027',
    overdue: false,
    outstanding: '26875000.00',
  }

  it('names the bill, what is left and the company, with Pay', () => {
    expect(billQueueRows([bill])[0]).toMatchObject({
      kind: 'bill',
      title: 'Pay BILL-0002 · Lagos Roofing Co.',
      meta: '₦26,875,000.00 · Victoria Gardens Dev. Ltd',
      due: { text: 'Due 9 Jan 2027', tone: 'amber' },
      action: 'Pay',
    })
    expect(
      billQueueRows([{ ...bill, overdue: true, dueWords: '12 days overdue' }])[0]?.due,
    ).toEqual({
      text: '12 days overdue',
      tone: 'rose',
    })
  })

  it('puts refunds and bills in one queue by date', () => {
    const rows = financeQueueRows(
      {
        refundsDue: [femi],
        billsDue: [bill, { ...bill, billId: 'b2', number: 'BILL-0001', dueDate: '2026-11-01' }],
      },
      new Date('2026-12-20T10:00:00Z'),
    )
    expect(rows.map((r) => r.title)).toEqual([
      'Pay BILL-0001 · Lagos Roofing Co.',
      'Refund due · SUB-0098',
      'Pay BILL-0002 · Lagos Roofing Co.',
    ])
  })

  it('leaves bills out when the organization has none to show', () => {
    expect(financeQueueRows({ refundsDue: [femi] }).map((r) => r.kind)).toEqual(['refund'])
  })
})

describe('WHT to remit in the queue', () => {
  const VG = '0193a000-0000-7000-8000-00000000a001'
  const wht = {
    key: { entityId: VG, month: '2026-12', authority: 'nrs' as const, state: null },
    label: 'Remit December WHT · ₦892,000.00 to the NRS',
    companyName: 'Victoria Gardens Dev. Ltd',
    amount: '892000.00',
    dueOn: '2027-01-21',
    dueWords: 'Due 21 Jan 2027',
    overdue: false,
  }

  it('names the period and company, amber while due and rose once overdue, with Record remittance', () => {
    const [row] = whtQueueRows([wht])
    expect(row).toMatchObject({
      kind: 'wht',
      title: 'Remit December WHT · ₦892,000.00 to the NRS',
      meta: 'Victoria Gardens Dev. Ltd',
      due: { text: 'Due 21 Jan 2027', tone: 'amber' },
      action: 'Record remittance',
      on: '2027-01-21',
    })
    const [late] = whtQueueRows([{ ...wht, overdue: true, dueWords: '3 days overdue' }])
    expect(late?.due).toEqual({ text: '3 days overdue', tone: 'rose' })
  })

  it('keys each tax office apart', () => {
    const ogun = {
      ...wht,
      key: { ...wht.key, authority: 'state' as const, state: 'Ogun' as const },
    }
    const [a, b] = whtQueueRows([wht, ogun])
    expect(a?.key).not.toBe(b?.key)
  })

  it('sorts in with refunds and bills by date', () => {
    const rows = financeQueueRows(
      { refundsDue: [femi], billsDue: [], whtDue: [{ ...wht, dueOn: '2026-11-21' }] },
      new Date('2026-12-20T10:00:00Z'),
    )
    expect(rows.map((r) => r.kind)).toEqual(['refund', 'wht'])
  })
})

describe('Unmatched money in in the queue', () => {
  it('leads the queue with the count and the naira total, opening the queue', () => {
    const rows = financeQueueRows({
      refundsDue: [femi],
      unmatched: { count: 2, naira: '3100000.00' },
    })
    expect(rows.map((r) => r.kind)).toEqual(['unmatched', 'refund'])
    expect(rows[0]).toMatchObject({
      title: '2 payments in Unmatched money in · ₦3,100,000.00',
      meta: "Paystack payments we couldn't place for certain",
      due: { text: 'Waiting', tone: 'amber' },
      action: 'Review payments',
    })
  })

  it('says one payment in the singular', () => {
    const [row] = financeQueueRows({ refundsDue: [], unmatched: { count: 1, naira: '500.00' } })
    expect(row?.title).toBe('1 payment in Unmatched money in · ₦500.00')
  })
})

describe('Unmatched money in on Finance Home (slice 14)', () => {
  it('says where the money came from once bank lines are counted', () => {
    const both = unmatchedQueueRow({ count: 9, naira: '4100000.00', paystack: 3, bankLines: 6 })
    expect(both.meta).toBe('3 Paystack, 6 bank lines')
    expect(both.source).toBeUndefined()
    const lines = unmatchedQueueRow({ count: 1, naira: '150000.00', bankLines: 1 })
    expect(lines).toMatchObject({
      title: '1 bank line to match · ₦150,000.00',
      meta: "Bank statement credits we couldn't place for certain",
      action: 'Match lines',
      source: 'statement',
    })
  })

  it('keeps slice 12’s words while only Paystack is counted', () => {
    const row = unmatchedQueueRow({ count: 2, naira: '3100000.00', paystack: 2 })
    expect(row.meta).toBe("Paystack payments we couldn't place for certain")
  })
})
