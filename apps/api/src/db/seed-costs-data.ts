import { DEFAULT_PHASE_WEIGHTS, type MaterialGroup, type ProjectPhase } from '@vento/shared'

// The golden thread's material library and BoQs (plan §10, PR 1). Days count back from the run
// date. Budgets follow the default phase weights (5/15/30/10/15/15/7/3), so seeded progress
// stays as slice 1 left it (Parkview 81%) while the MD's tile becomes budget-weighted. Each
// phase ends with a provisional sum that makes its total exact. Victoria Gardens Phase 2's
// 612-item import arrives with PR 2.

export type MaterialSeed = {
  name: string
  unit: string
  group: MaterialGroup
  /** The BoQ rate its linked items use. */
  boqRate: string
  /** Oldest first; the last is the latest. */
  rates: { daysAgo: number; rate: string; supplier?: string; note?: string }[]
}

const months = [170, 140, 110, 80, 50, 20]

/** Monthly prices over six months; a seventh lands 6 days ago. */
const series = (values: string[], supplier?: string) =>
  values.map((rate, i) => ({ daysAgo: months[i] ?? 6, rate, ...(supplier && { supplier }) }))

export const MATERIAL_SEEDS: readonly MaterialSeed[] = [
  {
    name: 'Cement 42.5R',
    unit: 'bag',
    group: 'cement_concrete',
    boqRate: '8600.00',
    // Ends at ₦9,800 a bag, 14.0% above the BoQ's ₦8,600.
    rates: series(['8600', '8800', '9000', '9200', '9400', '9600', '9800'], 'Okafor Cement Depot'),
  },
  {
    name: 'Y12 rebar',
    unit: 'tonne',
    group: 'steel',
    boqRate: '1150000.00',
    rates: series(
      ['1100000', '1120000', '1150000', '1180000', '1200000', '1230000', '1250000'],
      'Apapa Iron & Steel Traders',
    ),
  },
  {
    name: 'Sharp sand (30 t)',
    unit: 'trip',
    group: 'aggregates',
    boqRate: '150000.00',
    rates: series(
      ['150000', '155000', '160000', '170000', '175000', '180000'],
      'Lekki Building Supplies',
    ),
  },
  {
    name: 'Granite ¾″',
    unit: 'tonne',
    group: 'aggregates',
    boqRate: '28000.00',
    rates: series(['28000', '29000', '30000', '31000', '32000'], 'Lekki Building Supplies'),
  },
  {
    name: 'Sandcrete blocks 9″',
    unit: 'pc',
    group: 'blocks_masonry',
    boqRate: '550.00',
    rates: series(['550', '570', '580', '600', '610', '620'], 'Lekki Building Supplies'),
  },
  {
    name: 'Roofing sheet 0.55 mm',
    unit: 'm²',
    group: 'roofing',
    boqRate: '6500.00',
    rates: series(['6500', '6700', '6900', '7000', '7200'], 'Lagos Roofing Co.'),
  },
  {
    name: 'Diesel',
    unit: 'litre',
    group: 'fuel',
    boqRate: '1200.00',
    // Prices checked at the pump: entered, not quoted; down since the BoQ.
    rates: series(['1250', '1300', '1280', '1220', '1180', '1150']),
  },
]

/** Entered by mistake and withdrawn (question 10): stays in the history, struck through. */
export const WITHDRAWN_RATE = {
  material: 'Cement 42.5R',
  rate: '98000',
  daysAgo: 6,
  supplier: 'Okafor Cement Depot',
  reason: 'Typed 98,000 for 9,800',
}

export type ItemSeed = {
  description: string
  unit: string
  /** At Parkview's scale; other projects scale it. */
  quantity: string
  rate: string
  /** A MATERIAL_SEEDS name: the item uses its unit and BoQ rate. */
  material?: string
  /** Quantity 1 items scale by rate instead (a lump sum stays one). */
  lump?: boolean
}

/** Four lines per phase at Parkview's scale (₦1.6bn); a provisional sum makes each total exact. */
export const PHASE_ITEMS: Record<ProjectPhase, ItemSeed[]> = {
  site_prep: [
    { description: 'Site clearance and grubbing', unit: 'm²', quantity: '12000', rate: '1500' },
    { description: 'Excavation to reduced level', unit: 'm³', quantity: '4000', rate: '3500' },
    {
      description: 'Hoarding and site security',
      unit: 'item',
      quantity: '1',
      rate: '9500000',
      lump: true,
    },
    {
      description: 'Diesel for plant',
      unit: 'litre',
      quantity: '8000',
      rate: '',
      material: 'Diesel',
    },
  ],
  substructure: [
    {
      description: 'Cement for foundations',
      unit: '',
      quantity: '6000',
      rate: '',
      material: 'Cement 42.5R',
    },
    {
      description: 'Y12 rebar for footings',
      unit: '',
      quantity: '40',
      rate: '',
      material: 'Y12 rebar',
    },
    {
      description: 'Granite for blinding and footings',
      unit: '',
      quantity: '900',
      rate: '',
      material: 'Granite ¾″',
    },
    {
      description: 'Sharp sand for foundations',
      unit: '',
      quantity: '120',
      rate: '',
      material: 'Sharp sand (30 t)',
    },
  ],
  superstructure: [
    {
      description: 'Cement for blockwork and columns',
      unit: '',
      quantity: '14000',
      rate: '',
      material: 'Cement 42.5R',
    },
    {
      description: 'Y12 rebar for columns and beams',
      unit: '',
      quantity: '90',
      rate: '',
      material: 'Y12 rebar',
    },
    {
      description: 'Sandcrete blockwork 9 inch',
      unit: '',
      quantity: '120000',
      rate: '',
      material: 'Sandcrete blocks 9″',
    },
    { description: 'Formwork to suspended slabs', unit: 'm²', quantity: '6000', rate: '9500' },
  ],
  roofing: [
    {
      description: 'Roofing sheet 0.55 mm, long span',
      unit: '',
      quantity: '9000',
      rate: '',
      material: 'Roofing sheet 0.55 mm',
    },
    { description: 'Treated timber roof trusses', unit: 'm', quantity: '6000', rate: '4200' },
    { description: 'Fascia boards and gutters', unit: 'm', quantity: '1800', rate: '8500' },
    { description: 'Roof insulation', unit: 'm²', quantity: '9000', rate: '2000' },
  ],
  mep: [
    {
      description: 'Electrical installation, first fix',
      unit: 'item',
      quantity: '1',
      rate: '62000000',
      lump: true,
    },
    { description: 'Plumbing and drainage pipework', unit: 'm', quantity: '5000', rate: '9800' },
    { description: 'Water tanks and booster pumps', unit: 'nr', quantity: '12', rate: '2400000' },
    { description: 'Distribution boards', unit: 'nr', quantity: '60', rate: '350000' },
  ],
  finishing: [
    { description: 'Porcelain floor tiles', unit: 'm²', quantity: '12000', rate: '7500' },
    { description: 'Internal and external painting', unit: 'm²', quantity: '30000', rate: '1800' },
    { description: 'Doors and ironmongery', unit: 'nr', quantity: '240', rate: '150000' },
    {
      description: 'Cement for screeds and plaster',
      unit: '',
      quantity: '3000',
      rate: '',
      material: 'Cement 42.5R',
    },
  ],
  external_works: [
    { description: 'Interlocking paving to roads', unit: 'm²', quantity: '6000', rate: '7200' },
    { description: 'Perimeter fence with razor wire', unit: 'm', quantity: '800', rate: '45000' },
    {
      description: 'Granite for road base',
      unit: '',
      quantity: '400',
      rate: '',
      material: 'Granite ¾″',
    },
    { description: 'Street lighting', unit: 'nr', quantity: '40', rate: '250000' },
  ],
  handover: [
    { description: 'Final cleaning', unit: 'item', quantity: '1', rate: '6000000', lump: true },
    {
      description: 'As-built drawings and manuals',
      unit: 'item',
      quantity: '1',
      rate: '4500000',
      lump: true,
    },
    {
      description: 'Snagging allowance',
      unit: 'item',
      quantity: '1',
      rate: '15000000',
      lump: true,
    },
    {
      description: 'Defects liability retention',
      unit: 'item',
      quantity: '1',
      rate: '9000000',
      lump: true,
    },
  ],
}

export type BoqSeed = {
  project: string
  /** The BoQ total, split by the default weights. */
  total: string
  /** Parkview's scale is 1. */
  scale: string
  /** Keep the original as Start construction does (Parkview is already in construction). */
  baselineAtConstruction: boolean
}

export const BOQ_SEEDS: readonly BoqSeed[] = [
  {
    project: 'Parkview Residences',
    total: '1600000000.00',
    scale: '1',
    baselineAtConstruction: true,
  },
  // Planning, no baseline yet: 40 items, ₦420m.
  {
    project: 'Abuja Heights',
    total: '420000000.00',
    scale: '0.2625',
    baselineAtConstruction: false,
  },
]

/** Each phase's share of a total, by the default weights (they sum to 100). */
export const phaseShare = (phase: ProjectPhase): number => DEFAULT_PHASE_WEIGHTS[phase]
