import type { CloseChecklist, CloseOverview, OverviewRow } from '@vento/shared'
import { check, checklist, HELD, VG } from './close.fixture'
import type { RowList } from './use-overview-lists'

/*
 * All companies' test data: November 2026 has ended. Victoria Gardens has October locked and two
 * items open in November; Parkview locks October–November with nothing open; Lekki Pearl is
 * locked through November; Ikoyi Crest hasn't started.
 */

export const PV = '01900000-0000-7000-8000-00000000e002'
export const LP = '01900000-0000-7000-8000-00000000e003'
export const IC = '01900000-0000-7000-8000-00000000e004'

const NOVEMBER = { from: '2026-11-01', through: '2026-11-30', label: 'November 2026' }
const OCT_NOV = { from: '2026-10-01', through: '2026-11-30', label: 'October–November 2026' }

export const row = (over: Partial<OverviewRow> = {}): OverviewRow => ({
  entityId: VG,
  companyName: 'Victoria Gardens Dev. Ltd',
  state: 'ready',
  lockedThrough: '2026-10-31',
  blocked: null,
  reopenWaiting: null,
  next: NOVEMBER,
  ...over,
})

export const ROWS = {
  victoria: row(),
  parkview: row({
    entityId: PV,
    companyName: 'Parkview Residences SPV Ltd',
    lockedThrough: null,
    next: OCT_NOV,
  }),
  lekki: row({
    entityId: LP,
    companyName: 'Lekki Pearl Estates Ltd',
    lockedThrough: '2026-11-30',
    blocked: 'nothing_ended',
    next: null,
  }),
  ikoyi: row({
    entityId: IC,
    companyName: 'Ikoyi Crest Ltd',
    state: 'not_started',
    lockedThrough: null,
    blocked: 'not_started',
    next: null,
  }),
}

export const overview = (rows: OverviewRow[] = Object.values(ROWS)): CloseOverview => ({
  through: '2026-11-30',
  label: 'November 2026',
  rows,
})

/** Victoria's November (one item open of two) and Parkview's October–November (all done). */
export const LISTS: Record<string, CloseChecklist> = {
  [VG]: checklist({ items: [check(), HELD] }),
  [PV]: checklist({
    entityId: PV,
    companyName: 'Parkview Residences SPV Ltd',
    span: OCT_NOV,
    items: [check()],
  }),
}

/** The lists as the overview's hook would hand them over. */
export function loaded(lists: Record<string, CloseChecklist | 'failed'> = LISTS) {
  return new Map<string, RowList>(
    Object.entries(lists).map(([id, l]) => [
      id,
      {
        list: l === 'failed' ? undefined : l,
        failed: l === 'failed',
        retrying: false,
        retry: () => {},
      },
    ]),
  )
}
