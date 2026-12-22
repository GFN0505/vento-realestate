import type { PriceOverview, UnitDetail, UnitGrid, UnitTile } from '@vento/shared'

/* Golden-thread shapes for Sales' component tests (Victoria Gardens Phase 2). */

export const IDS = {
  project: '01900000-0000-7000-8000-000000000001',
  blockA: '01900000-0000-7000-8000-0000000000a1',
  blockB: '01900000-0000-7000-8000-0000000000b1',
  terrace: '01900000-0000-7000-8000-0000000000c1',
  fourBed: '01900000-0000-7000-8000-0000000000c2',
  unit: '01900000-0000-7000-8000-0000000000d1',
  phase2: '01900000-0000-7000-8000-0000000000e2',
  phase3: '01900000-0000-7000-8000-0000000000e3',
  entity: '01900000-0000-7000-8000-0000000000f1',
} as const

const id = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`

export function tileFixture(n: number, overrides: Partial<UnitTile> = {}): UnitTile {
  return {
    id: id(1000 + n),
    number: `A-${String(n).padStart(2, '0')}`,
    areaId: IDS.blockA,
    typeId: IDS.terrace,
    status: 'available',
    listPrice: '85000000.00',
    priceSource: 'type',
    ...overrides,
  }
}

export function gridFixture(overrides: Partial<UnitGrid> = {}): UnitGrid {
  const items = [
    tileFixture(1, { listPrice: '90000000.00', priceSource: 'unit' }),
    tileFixture(2, { status: 'not_released' }),
    tileFixture(3, { status: 'reserved' }),
    tileFixture(4, {
      areaId: IDS.blockB,
      number: 'B-01',
      typeId: IDS.fourBed,
      listPrice: null,
      priceSource: null,
    }),
  ]
  return {
    items,
    page: 1,
    pageSize: 300,
    total: items.length,
    project: {
      id: IDS.project,
      name: 'Victoria Gardens Phase 2',
      entityId: IDS.entity,
      entityName: 'Victoria Gardens Dev. Ltd',
      readOnly: null,
    },
    types: [
      {
        id: IDS.terrace,
        name: '3-bed terrace',
        kind: 'house',
        bedrooms: 3,
        sizeSqm: '180.00',
        finishState: null,
      },
      {
        id: IDS.fourBed,
        name: '4-bed terrace',
        kind: 'house',
        bedrooms: 4,
        sizeSqm: '220.00',
        finishState: null,
      },
    ],
    areas: [
      { id: IDS.blockA, name: 'Block A' },
      { id: IDS.blockB, name: 'Block B' },
    ],
    counts: {
      total: 4,
      available: 2,
      reserved: 1,
      sold: 0,
      notReleased: 1,
      blocked: 0,
      noPrice: 1,
    },
    currentList: { id: IDS.phase2, name: 'Phase 2 prices', effectiveFrom: '2026-11-01' },
    block: null,
    needsParcel: false,
    can: { create: true, edit: true, delete: true },
    ...overrides,
  }
}

export function unitFixture(overrides: Partial<UnitDetail> = {}): UnitDetail {
  return {
    id: IDS.unit,
    number: 'A-14',
    project: { id: IDS.project, name: 'Victoria Gardens Phase 2' },
    area: { id: IDS.blockA, name: 'Block A' },
    type: { id: IDS.terrace, name: '3-bed terrace' },
    sizeSqm: '180.00',
    status: 'available',
    listPrice: '85000000.00',
    blocked: false,
    archivedAt: null,
    notes: null,
    version: 1,
    createdAt: '2026-12-01T09:00:00.000Z',
    createdBy: { name: 'Grace Umeh' },
    priceSource: 'type',
    priceHistory: [],
    block: null,
    needsParcel: false,
    currentList: { id: IDS.phase2, name: 'Phase 2 prices', effectiveFrom: '2026-11-01' },
    can: { edit: true, release: true, holdBack: true, archive: true, restore: false },
    refusals: {},
    readOnly: null,
    hold: null,
    sale: null,
    ...overrides,
  }
}

export function overviewFixture(overrides: Partial<PriceOverview> = {}): PriceOverview {
  return {
    columns: [
      {
        id: IDS.phase2,
        name: 'Phase 2 prices',
        phase: 'current',
        effectiveFrom: '2026-11-01',
        waiting: null,
        lastDecision: null,
        charges: [
          {
            position: 1,
            name: 'Legal fee',
            basis: 'percent',
            amount: null,
            percent: '5.0000',
            due: 'with_deposit',
          },
        ],
      },
      {
        id: IDS.phase3,
        name: 'Phase 3 prices',
        phase: 'draft',
        effectiveFrom: '2027-02-01',
        waiting: { requestId: id(9), waitingFor: 'Finance', isOwn: true },
        lastDecision: null,
        charges: [],
      },
    ],
    rows: [
      {
        type: { id: IDS.terrace, name: '3-bed terrace' },
        unitCount: 40,
        prices: ['85000000.00', '92000000.00'],
        change: '+8.2%',
      },
      {
        type: { id: IDS.fourBed, name: '4-bed terrace' },
        unitCount: 20,
        prices: ['98000000.00', null],
        change: null,
      },
    ],
    unitPrices: [
      { unit: { id: id(1001), number: 'A-01' }, prices: ['90000000.00', '97000000.00'] },
    ],
    ...overrides,
  }
}
