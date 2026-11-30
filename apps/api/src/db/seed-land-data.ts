import type {
  NigerianState,
  ParcelStatus,
  TitleDocumentType,
  TitleStageStatus,
  TitleStageType,
} from '@vento/shared'

// The six golden-thread parcels (plan §9, LandTitle board): 45.00 ha in all. Days are counted
// back from the run date. The plan's "Vento Homes Ltd" parcels sit under the seed's holding
// company, Victoria Gardens Dev. Ltd: in the fictional world Vento Homes Ltd is the
// organization, not one of its companies (DESIGN-NOTES "Fictional world").

export type ParcelSeed = {
  reference: number
  name: string
  company: 'victoria' | 'parkview' | 'lekki'
  state: NigerianState
  lga: string
  area: string
  sizeHa: string
  status: ParcelStatus
  acquiredOn?: string
  cost?: string
  seller?: string
  /** When Ngozi added it, in days before the run. */
  addedDaysAgo: number
  stages: {
    type: TitleStageType
    status: TitleStageStatus
    daysAgo?: number
    note?: string
    followUpDaysAgo?: number
    reference?: string
    issuedBy?: string
  }[]
  documents: { type: TitleDocumentType; name?: string; kind?: 'pdf' | 'png'; number?: string }[]
}

const LAGOS_LANDS = 'Lagos State Lands Bureau'

export const LAND_PARCELS: readonly ParcelSeed[] = [
  {
    reference: 7,
    name: 'Admiralty Way plot',
    company: 'victoria',
    state: 'Lagos',
    lga: 'Eti-Osa',
    area: 'Lekki Phase 1',
    sizeHa: '0.90',
    status: 'titled',
    acquiredOn: '2023-06-12',
    cost: '310000000.00',
    addedDaysAgo: 620,
    stages: [
      {
        type: 'survey_plan',
        status: 'granted',
        daysAgo: 600,
        issuedBy: 'Office of the Surveyor-General, Lagos',
      },
      {
        type: 'excision_gazette',
        status: 'granted',
        daysAgo: 560,
        issuedBy: 'Lagos State Government',
      },
      {
        type: 'c_of_o',
        status: 'granted',
        daysAgo: 430,
        reference: 'LND/CO/2025/0118',
        issuedBy: LAGOS_LANDS,
      },
    ],
    documents: [
      { type: 'survey_plan' },
      { type: 'excision_gazette' },
      { type: 'c_of_o', number: 'LND/CO/2025/0118' },
    ],
  },
  {
    reference: 9,
    name: 'Victoria Gardens tract',
    company: 'victoria',
    state: 'Lagos',
    lga: 'Eti-Osa',
    area: 'Ajah',
    sizeHa: '6.80',
    status: 'titled',
    acquiredOn: '2024-02-20',
    cost: '1950000000.00',
    addedDaysAgo: 540,
    stages: [
      {
        type: 'survey_plan',
        status: 'granted',
        daysAgo: 520,
        issuedBy: 'Office of the Surveyor-General, Lagos',
      },
      {
        type: 'excision_gazette',
        status: 'granted',
        daysAgo: 470,
        issuedBy: 'Lagos State Government',
      },
      {
        type: 'c_of_o',
        status: 'granted',
        daysAgo: 300,
        reference: 'LND/CO/2025/0907',
        issuedBy: LAGOS_LANDS,
      },
    ],
    documents: [
      { type: 'survey_plan', kind: 'png' },
      { type: 'excision_gazette' },
      { type: 'c_of_o', number: 'LND/CO/2025/0907' },
    ],
  },
  {
    reference: 12,
    name: 'Plot 22, Folu Ayo',
    company: 'lekki',
    state: 'Lagos',
    lga: 'Ibeju-Lekki',
    area: 'Ibeju-Lekki',
    sizeHa: '4.20',
    status: 'acquired',
    acquiredOn: '2025-03-14',
    cost: '840000000.00',
    seller: 'Adeyemi family',
    addedDaysAgo: 250,
    stages: [
      {
        type: 'survey_plan',
        status: 'granted',
        daysAgo: 240,
        issuedBy: 'Office of the Surveyor-General, Lagos',
      },
      {
        type: 'excision_gazette',
        status: 'granted',
        daysAgo: 120,
        issuedBy: 'Lagos State Government',
      },
      { type: 'c_of_o', status: 'in_progress', daysAgo: 30 },
      { type: 'governors_consent', status: 'not_started' },
    ],
    // The gazette's document too: a granted stage always has its evidence in the vault.
    documents: [
      { type: 'family_receipt', kind: 'png' },
      { type: 'survey_plan' },
      { type: 'excision_gazette' },
    ],
  },
  {
    reference: 15,
    name: 'Parkview Block B',
    company: 'parkview',
    state: 'Lagos',
    lga: 'Kosofe',
    area: 'Gbagada',
    sizeHa: '1.10',
    status: 'acquired',
    acquiredOn: '2024-08-01',
    cost: '420000000.00',
    addedDaysAgo: 330,
    stages: [
      { type: 'survey_plan', status: 'granted', daysAgo: 320 },
      { type: 'excision_gazette', status: 'granted', daysAgo: 200 },
      {
        type: 'c_of_o',
        status: 'submitted',
        daysAgo: 40,
        followUpDaysAgo: 1,
        reference: 'LSLB/CO/2026/2231',
        issuedBy: LAGOS_LANDS,
      },
    ],
    documents: [{ type: 'survey_plan' }, { type: 'excision_gazette' }],
  },
  {
    reference: 18,
    name: 'Idu family land',
    company: 'victoria',
    state: 'FCT',
    lga: 'Abuja Municipal',
    area: 'Idu',
    sizeHa: '12.00',
    status: 'acquired',
    acquiredOn: '2025-07-01',
    cost: '2100000000.00',
    seller: 'Idu family',
    addedDaysAgo: 150,
    stages: [
      { type: 'survey_plan', status: 'granted', daysAgo: 140, issuedBy: 'FCT Surveyor-General' },
      {
        type: 'r_of_o',
        status: 'queried',
        daysAgo: 25,
        note: "Registry asked for the family's consent letter",
        reference: 'AGIS/RO/2026/0457',
        issuedBy: 'AGIS',
      },
      { type: 'c_of_o', status: 'in_progress', daysAgo: 94 },
    ],
    documents: [{ type: 'survey_plan' }, { type: 'other', name: 'Query letter', kind: 'png' }],
  },
  {
    reference: 21,
    name: 'Epe farmland',
    company: 'victoria',
    state: 'Lagos',
    lga: 'Epe',
    area: 'Epe',
    sizeHa: '20.00',
    status: 'prospect',
    addedDaysAgo: 12,
    stages: [
      { type: 'survey_plan', status: 'not_started' },
      { type: 'excision_gazette', status: 'not_started' },
      { type: 'c_of_o', status: 'not_started' },
    ],
    documents: [],
  },
]

/**
 * The golden thread's boundaries (slice 3 plan §9), fictional samples: a centre (WGS 84) put on
 * the parcel's grid, plus fixed offsets in metres chosen for the target area. P-0021 Epe
 * farmland has none (a prospect), so the map says "5 of 6 parcels have a boundary". No seeded
 * overlaps; the e2e makes one. P-0015's 1.13 ha against the plan's 1.10 ha shows the warning.
 */
export type BoundarySeed = {
  reference: number
  system: 'minna_utm_31n' | 'minna_utm_32n' | 'minna_west_belt'
  /** [lng, lat]. */
  centre: [number, number]
  beacons: { label: string; offset: [string, string] }[]
  /** On the survey plan, in hectares. */
  surveyPlanHa: string
}

export const LAND_BOUNDARIES: readonly BoundarySeed[] = [
  {
    reference: 12,
    system: 'minna_utm_31n',
    centre: [3.792, 6.468],
    beacons: [
      { label: 'SC/LA 4410', offset: ['-82.98', '65.69'] },
      { label: 'SC/LA 4411', offset: ['127.93', '80.21'] },
      { label: 'SC/LA 4412', offset: ['181.17', '-58.09'] },
      { label: 'SC/LA 4413', offset: ['53.25', '-113.41'] },
      { label: 'SC/LA 4414', offset: ['-100.96', '-80.91'] },
    ],
    surveyPlanHa: '4.20',
  },
  {
    reference: 9,
    system: 'minna_utm_31n',
    centre: [3.581, 6.469],
    beacons: [
      { label: 'SC/LA 3021', offset: ['-130.13', '104.11'] },
      { label: 'SC/LA 3022', offset: ['52.05', '130.13'] },
      { label: 'SC/LA 3023', offset: ['182.18', '34.70'] },
      { label: 'SC/LA 3024', offset: ['147.48', '-112.78'] },
      { label: 'SC/LA 3025', offset: ['-34.70', '-138.81'] },
      { label: 'SC/LA 3026', offset: ['-164.83', '-17.35'] },
    ],
    surveyPlanHa: '6.80',
  },
  {
    reference: 15,
    system: 'minna_west_belt',
    centre: [3.387, 6.556],
    beacons: [
      { label: 'SC/LA 5180', offset: ['-50.50', '55.55'] },
      { label: 'SC/LA 5181', offset: ['60.60', '48.48'] },
      { label: 'SC/LA 5182', offset: ['55.55', '-50.50'] },
      { label: 'SC/LA 5183', offset: ['-58.58', '-45.45'] },
    ],
    surveyPlanHa: '1.10',
  },
  {
    reference: 18,
    system: 'minna_utm_32n',
    centre: [7.32, 9.045],
    beacons: [
      { label: 'SC/FCT 2207', offset: ['-176.00', '140.80'] },
      { label: 'SC/FCT 2208', offset: ['79.20', '184.81'] },
      { label: 'SC/FCT 2209', offset: ['211.21', '35.20'] },
      { label: 'SC/FCT 2210', offset: ['158.40', '-167.20'] },
      { label: 'SC/FCT 2211', offset: ['-96.80', '-184.81'] },
      { label: 'SC/FCT 2212', offset: ['-220.01', '-26.40'] },
    ],
    surveyPlanHa: '12.00',
  },
  {
    reference: 7,
    system: 'minna_utm_31n',
    centre: [3.47, 6.446],
    beacons: [
      { label: 'SC/LA 1102', offset: ['-49.62', '41.35'] },
      { label: 'SC/LA 1103', offset: ['53.75', '45.48'] },
      { label: 'SC/LA 1104', offset: ['48.58', '-47.55'] },
      { label: 'SC/LA 1105', offset: ['-51.68', '-42.38'] },
    ],
    surveyPlanHa: '0.90',
  },
]
