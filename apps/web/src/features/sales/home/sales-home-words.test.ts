import { describe, expect, it } from 'vitest'
import {
  applicationQueueRows,
  availabilityLine,
  availableValueLine,
  byProjectLine,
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
