import { describe, expect, it } from 'vitest'
import {
  allocationQueueRows,
  amountText,
  applicationQueueRows,
  availabilityLine,
  availableValueLine,
  byProjectLine,
  overdueTileWords,
  promiseQueueRows,
  queueEmpty,
} from './sales-home-words'

const units = {
  count: 84,
  value: '7300000000.00',
  unpriced: 0,
  byProject: [
    { id: 'a', name: 'Victoria Gardens Phase 2', count: 60, value: '5400000000.00' },
    { id: 'b', name: 'Lekki Pearl', count: 12, value: '864000000.00' },
  ],
}

describe('Sales home words', () => {
  it('values available units at list prices and says how many have none', () => {
    expect(availableValueLine(units)).toBe('₦7.3bn at list prices')
    expect(availableValueLine({ ...units, unpriced: 3 })).toBe(
      '₦7.3bn at list prices · 3 without a price',
    )
    expect(availableValueLine({ ...units, unpriced: 84, value: '0.00' })).toBe('No prices yet')
  })

  it('names the projects with the most', () => {
    expect(byProjectLine(units)).toBe('Victoria Gardens Phase 2 60 · Lekki Pearl 12')
  })

  it('lists only what a project has', () => {
    const row = {
      projectId: 'a',
      name: 'A',
      available: 16,
      reserved: 6,
      sold: 38,
      notReleased: 0,
      blocked: 0,
      total: 60,
    }
    expect(availabilityLine(row)).toBe('6 reserved · 38 sold')
    expect(availabilityLine({ ...row, reserved: 0, sold: 0 })).toBe('None reserved or sold yet')
  })
})

describe('the Sales queue', () => {
  const now = new Date('2026-12-23T10:00:00.000Z')
  const item = (submittedAt: string) => ({
    id: 'a',
    number: 'APP-0031',
    applicantName: 'Adaeze Okonkwo',
    projectName: 'Victoria Gardens Phase 2',
    submittedAt,
  })

  it('names the applicant and project, and turns amber at 3 days and rose at 14', () => {
    const [fresh, waiting, late] = applicationQueueRows(
      [
        item('2026-12-23T08:00:00.000Z'),
        item('2026-12-20T08:00:00.000Z'),
        item('2026-12-09T20:14:00.000Z'),
      ],
      now,
    )
    expect(fresh).toMatchObject({
      title: 'Application from Adaeze Okonkwo to review',
      meta: 'Victoria Gardens Phase 2 · submitted 23 Dec',
      action: 'Review',
      due: { text: 'Today', tone: 'slate', badge: 'New' },
    })
    expect(waiting?.due).toEqual({ text: '3 days ago', tone: 'amber', badge: 'Waiting' })
    expect(late?.due).toEqual({ text: '14 days ago', tone: 'rose', badge: 'Late' })
  })
})

describe('the Sales queue’s allocations', () => {
  it('reads "A-14 ready for allocation · 52% paid" with the buyer and project', () => {
    const [row] = allocationQueueRows([
      {
        subscriptionId: 's1',
        number: 'SUB-0142',
        unitNumber: 'A-14',
        projectName: 'Victoria Gardens Phase 2',
        buyerName: 'Adaeze Okonkwo',
        percentPaid: 52,
      },
    ])
    expect(row).toMatchObject({
      subscriptionId: 's1',
      title: 'A-14 ready for allocation',
      meta: 'Adaeze Okonkwo · Victoria Gardens Phase 2',
      due: { text: '52% paid', tone: 'slate', badge: 'Ready' },
      action: 'Issue allocation letter',
    })
  })

  it('says what an empty queue means for the parts someone has', () => {
    expect(queueEmpty({ applications: true, allocations: true })).toBe(
      'Nothing to review or allocate.',
    )
    expect(queueEmpty({ applications: false, allocations: true })).toBe(
      'No sales are ready for allocation.',
    )
    expect(queueEmpty({ applications: true, allocations: false })).toBe(
      'No applications to review.',
    )
  })
})

describe('the Overdue tile and promises (slice 7)', () => {
  const overdue = {
    amountNgnApprox: '12600000.00',
    approximate: false,
    buyers: 1,
    sales: 1,
    byCurrency: [{ currency: 'NGN' as const, amount: '12600000.00', sales: 1 }],
  }

  it('reads "₦12.6m · 1 buyer", with "≈" when a foreign sale is in it', () => {
    expect(overdueTileWords(overdue)).toEqual({ value: '₦12.6m', detail: '1 buyer' })
    expect(overdueTileWords({ ...overdue, approximate: true, buyers: 3 })).toEqual({
      value: '≈ ₦12.6m',
      detail: '3 buyers',
    })
  })

  it('says everyone is up to date when nobody is behind', () => {
    expect(overdueTileWords({ ...overdue, amountNgnApprox: '0.00', buyers: 0, sales: 0 })).toEqual({
      value: '₦0',
      detail: 'Everyone’s up to date',
    })
  })

  it('writes amounts from the string, in their own currency', () => {
    expect(amountText('12600000.00', 'NGN')).toBe('₦12,600,000.00')
    expect(amountText('4900.5', 'GBP')).toBe('£4,900.50')
  })

  it('reads "Tunde Bakare promised to pay today" → Open subscription', () => {
    const [row] = promiseQueueRows([
      {
        subscriptionId: '01900000-0000-7000-8000-000000000098',
        number: 'SUB-0098',
        buyerName: 'Tunde Bakare',
        unitNumber: 'C-09',
        amount: '12600000.00',
        currency: 'NGN',
      },
    ])
    expect(row).toMatchObject({
      title: 'Tunde Bakare promised to pay today',
      meta: 'C-09 · ₦12,600,000.00 overdue',
      due: { text: 'Today', tone: 'amber', badge: 'Promised' },
      action: 'Open subscription',
    })
  })
})
