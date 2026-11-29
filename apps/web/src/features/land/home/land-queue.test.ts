import type { LandNextDateQueueItem, LandStageQueueItem } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { LAND_QUEUE_LIMIT, landQueueRows } from './land-queue'

const TODAY = '2026-11-28'

let n = 0
function item(overrides: Partial<LandStageQueueItem>): LandStageQueueItem {
  n += 1
  return {
    kind: 'query',
    parcelId: `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`,
    parcelName: 'Plot 22, Folu Ayo',
    stageId: `0193b000-0000-7000-8000-${String(n).padStart(12, '0')}`,
    stageType: 'governors_consent',
    due: '2026-11-03',
    days: 25,
    ...overrides,
  }
}

function nextDate(overrides: Partial<LandNextDateQueueItem>): LandNextDateQueueItem {
  n += 1
  return {
    kind: 'next_date',
    parcelId: `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`,
    parcelName: 'Plot 22, Folu Ayo',
    encumbranceId: `0193c000-0000-7000-8000-${String(n).padStart(12, '0')}`,
    encumbranceType: 'court_order',
    blocksSales: true,
    due: '2026-12-10',
    days: -12,
    ...overrides,
  }
}

describe('Land & legal queue', () => {
  it("asks to answer the registry's query on the stage and parcel", () => {
    const [row] = landQueueRows([item({ kind: 'query' })], TODAY)
    expect(row).toMatchObject({
      title: "Answer the registry's query",
      meta: "Governor's consent, Plot 22, Folu Ayo",
      due: { text: 'Queried 3 Nov', tone: 'amber' },
      action: 'Update stage',
      open: { stage: 'governors_consent' },
    })
  })

  it('asks for a follow-up today, and calls an older one late', () => {
    const rows = landQueueRows(
      [
        item({ kind: 'follow_up', due: TODAY, days: 0, parcelName: 'Plot 22' }),
        item({ kind: 'follow_up', due: '2026-11-25', days: 3, stageType: 'c_of_o' }),
      ],
      TODAY,
    )
    expect(rows.map((r) => [r.title, r.due.text, r.due.tone])).toEqual([
      ['Follow up C of O', 'Due 25 Nov', 'rose'],
      ["Follow up governor's consent", 'Today', 'amber'],
    ])
  })

  it('says how long a stage has had no movement', () => {
    const [row] = landQueueRows(
      [
        item({
          kind: 'stalled',
          stageType: 'c_of_o',
          parcelName: 'Idu family land',
          due: '2025-08-26',
          days: 94,
        }),
      ],
      TODAY,
    )
    expect(row).toMatchObject({
      title: 'No movement on C of O for 94 days',
      meta: 'Idu family land',
      due: { text: 'Since 26 Aug 2025', tone: 'rose', badge: 'Stalled' },
    })
  })

  it('sorts by due date, then a query before a follow-up before a stalled stage', () => {
    const rows = landQueueRows(
      [
        item({ kind: 'stalled', due: '2026-08-01', parcelName: 'C' }),
        item({ kind: 'follow_up', due: '2026-08-01', parcelName: 'B' }),
        item({ kind: 'query', due: '2026-09-01', parcelName: 'A' }),
        item({ kind: 'query', due: '2026-08-01', parcelName: 'D' }),
      ],
      TODAY,
    )
    expect(rows.map((r) => r.meta.split(', ').at(-1))).toEqual(['D', 'B', 'C', 'A'])
  })

  it('shows at most 20 items, each with its own key', () => {
    const many = Array.from({ length: 25 }, () => item({}))
    const rows = landQueueRows(many, TODAY)
    expect(rows).toHaveLength(LAND_QUEUE_LIMIT)
    expect(new Set(rows.map((r) => r.key)).size).toBe(LAND_QUEUE_LIMIT)
  })

  it('names a coming hearing on the parcel, as a blocker that opens its encumbrances', () => {
    const [row] = landQueueRows([nextDate({})], TODAY)
    expect(row).toMatchObject({
      title: 'Hearing on 10 Dec',
      meta: 'Court order, Plot 22, Folu Ayo',
      due: { text: 'In 12 days', tone: 'rose', badge: 'Blocker' },
      action: 'Open parcel',
      open: { tab: 'encumbrances' },
    })
  })

  it("calls other claims' dates the next date, amber when they don't block sales", () => {
    const [row] = landQueueRows(
      [nextDate({ encumbranceType: 'mortgage', blocksSales: false, due: '2026-11-29', days: -1 })],
      TODAY,
    )
    expect(row).toMatchObject({
      title: 'Next date 29 Nov',
      meta: 'Mortgage, Plot 22, Folu Ayo',
      due: { text: 'Tomorrow', tone: 'amber', badge: 'Due' },
    })
  })

  it('keeps a passed hearing until the next date is set', () => {
    const rows = landQueueRows(
      [
        nextDate({ due: '2026-11-14', days: 14 }),
        nextDate({ encumbranceType: 'caveat', blocksSales: false, due: TODAY, days: 0 }),
        nextDate({ encumbranceType: 'lien', blocksSales: false, due: '2026-11-27', days: 1 }),
      ],
      TODAY,
    )
    expect(rows.map((r) => [r.title, r.due.text, r.due.tone, r.due.badge])).toEqual([
      ['Hearing was on 14 Nov · set the next date', '14 days ago', 'rose', 'Blocker'],
      ['Next date was 27 Nov · set the next date', 'Yesterday', 'rose', 'Late'],
      ['Next date 28 Nov', 'Today', 'amber', 'Due'],
    ])
  })

  it('puts a sales block first on a due tie, and a claim that does not block after a query', () => {
    const due = '2026-11-03'
    const rows = landQueueRows(
      [
        item({ kind: 'query', due, parcelName: 'A' }),
        nextDate({
          due,
          days: 25,
          blocksSales: false,
          encumbranceType: 'mortgage',
          parcelName: 'B',
        }),
        nextDate({ due, days: 25, parcelName: 'C' }),
        item({ kind: 'stalled', due, parcelName: 'D' }),
      ],
      TODAY,
    )
    expect(rows.map((r) => r.meta.split(', ').at(-1))).toEqual(['C', 'A', 'B', 'D'])
  })

  it('opens a stage item on Update title stage for that stage', () => {
    const [row] = landQueueRows([item({ kind: 'query', stageType: 'c_of_o' })], TODAY)
    expect(row?.open).toEqual({ stage: 'c_of_o' })
  })
})
