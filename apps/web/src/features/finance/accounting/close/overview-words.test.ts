import { describe, expect, it } from 'vitest'
import { IC, LISTS, loaded, overview, PV, ROWS, row } from './overview.fixture'
import {
  headerWhyText,
  lockManyLabel,
  overviewLine,
  rowBadge,
  rowLockText,
  rowWhyText,
} from './overview-words'
import { lockManyInputOf, lockManyPlan } from './use-lock-many'

describe('All companies words', () => {
  it('says where each lock stands, or nothing before the books start', () => {
    expect(rowLockText(ROWS.victoria)).toBe('Locked through 31 Oct 2026')
    expect(rowLockText(ROWS.parkview)).toBe('Nothing locked yet')
    expect(rowLockText(ROWS.ikoyi)).toBeNull()
  })

  it('says why a company can’t take the month', () => {
    const o = overview()
    expect(rowWhyText(ROWS.victoria, o)).toBeNull()
    expect(rowWhyText(ROWS.lekki, o)).toBe('Already locked through 30 Nov 2026.')
    expect(rowWhyText(ROWS.ikoyi, o)).toBe("Its books haven't started.")
    const waiting = row({
      blocked: 'reopen_waiting',
      next: null,
      reopenWaiting: { requestId: IC, from: '2026-10-01', by: 'Tunde Ola' },
    })
    expect(rowWhyText(waiting, o)).toBe('Reopening from October 2026 is waiting for approval.')
    const late = row({ lockedThrough: null, next: null })
    expect(rowWhyText(late, o)).toBe('Its books start after November 2026.')
  })

  it('badges each state with a word, not colour alone', () => {
    const o = overview()
    expect(rowBadge(ROWS.victoria, o, undefined)).toEqual({ tone: 'slate', label: 'Checking' })
    expect(rowBadge(ROWS.victoria, o, 1)).toEqual({ tone: 'amber', label: '1 open item' })
    expect(rowBadge(ROWS.parkview, o, 0)).toEqual({ tone: 'blue', label: 'Ready to lock' })
    expect(rowBadge(ROWS.lekki, o, undefined)).toEqual({ tone: 'emerald', label: 'Locked' })
    expect(rowBadge(ROWS.ikoyi, o, undefined)).toEqual({ tone: 'slate', label: 'Not started' })
  })

  it('counts the companies locked through the month in the header', () => {
    expect(overviewLine(overview())).toBe('1 of 4 companies locked through 30 Nov 2026')
    expect(overviewLine(overview([]))).toBeNull()
  })

  it('says why the header’s Lock is off', () => {
    expect(headerWhyText(overview(), 2)).toBeNull()
    expect(headerWhyText(overview([ROWS.lekki]), 0)).toBe(
      'Every company is locked through 30 Nov 2026.',
    )
    expect(headerWhyText(overview([ROWS.lekki, ROWS.ikoyi]), 0)).toBe(
      'Every company with books is locked through 30 Nov 2026.',
    )
    expect(headerWhyText(overview([ROWS.ikoyi]), 0)).toBe('No company can be locked now.')
    expect(headerWhyText(overview([]), 0)).toBeNull()
  })

  it('names the button by month and how many', () => {
    expect(lockManyLabel('2026-11-30', 2)).toBe('Lock November for 2 companies')
    expect(lockManyLabel('2026-11-30', 1)).toBe('Lock November for 1 company')
  })
})

describe('what Lock many will do', () => {
  it('waits while a lockable company’s checklist is still loading', () => {
    expect(lockManyPlan(overview(), loaded({ [PV]: 'failed' }))).toBeNull()
  })

  it('locks the ready companies and lists the others with why', () => {
    const plan = lockManyPlan(overview(), loaded())
    expect(plan?.lock.map((l) => l.row.companyName)).toEqual([
      'Victoria Gardens Dev. Ltd',
      'Parkview Residences SPV Ltd',
    ])
    expect(plan?.skip.map((s) => [s.row.companyName, s.why])).toEqual([
      ['Lekki Pearl Estates Ltd', 'Already locked through 30 Nov 2026.'],
      ['Ikoyi Crest Ltd', "Its books haven't started."],
    ])
    expect(plan?.open).toBe(1)
  })

  it('skips a company whose checklist couldn’t load, rather than sending it unseen', () => {
    const plan = lockManyPlan(overview(), loaded({ ...LISTS, [PV]: 'failed' }))
    expect(plan?.skip[0]).toMatchObject({
      row: ROWS.parkview,
      why: "Its checklist couldn't load. Lock it on its own.",
    })
  })

  it('sends each company’s lock and open items as seen, with the one reason', () => {
    const plan = lockManyPlan(overview(), loaded())
    if (!plan) throw new Error('no plan')
    expect(lockManyInputOf(plan, 'Held cash is with compliance')).toEqual({
      through: '2026-11-30',
      reason: 'Held cash is with compliance',
      companies: [
        {
          entityId: ROWS.victoria.entityId,
          seenLockedThrough: '2026-10-31',
          seenOpen: 1,
          seenItems: [{ key: 'aml_holds', amount: '14000000.00' }],
        },
        { entityId: PV, seenLockedThrough: null, seenOpen: 0, seenItems: [] },
      ],
    })
  })
})
