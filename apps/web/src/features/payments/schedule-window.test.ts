import type { InstalmentStatus } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { scheduleWindow } from './schedule-window'

const rows = (...s: InstalmentStatus[]) => s.map((status) => ({ status }))

describe('scheduleWindow', () => {
  it('starts a preview at the top and shows the first rows', () => {
    expect(
      scheduleWindow(
        Array.from({ length: 26 }, () => ({})),
        6,
      ),
    ).toEqual({ start: 0, end: 6 })
  })

  it('folds the paid rows away and shows the next due onwards', () => {
    const r = rows('paid', 'paid', 'paid', 'due', 'upcoming', 'upcoming', 'upcoming')
    expect(scheduleWindow(r, 3)).toEqual({ start: 3, end: 7 })
  })

  it('shows every overdue row and the one after, however many', () => {
    const r = rows(
      'paid',
      'paid',
      'overdue',
      'overdue',
      'overdue',
      'overdue',
      'due',
      'upcoming',
      'upcoming',
      'upcoming',
    )
    expect(scheduleWindow(r, 2)).toEqual({ start: 2, end: 7 })
  })

  it('keeps a single paid row in view, and shows the last row rather than a fold of one', () => {
    expect(scheduleWindow(rows('paid', 'due', 'upcoming', 'upcoming'), 2)).toEqual({
      start: 0,
      end: 2,
    })
    expect(scheduleWindow(rows('paid', 'due', 'upcoming'), 2)).toEqual({ start: 0, end: 3 })
  })

  it('shows a plan paid in full from the top', () => {
    expect(scheduleWindow(rows('paid', 'paid', 'paid'), 6)).toEqual({ start: 0, end: 3 })
  })
})
