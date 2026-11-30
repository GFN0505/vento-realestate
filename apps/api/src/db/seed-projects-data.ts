import type { ProjectPhase, ProjectStatus, ProjectType } from '@vento/shared'
import type { ParcelSeed } from './seed-land-data'

// The golden thread's four projects (plan §9). Days are counted from the run date, so Victoria
// Gardens Phase 2's roof slab is always 12 days late. Each runs on one seeded parcel and takes
// its location from it. With the default weights:
//   Victoria Gardens Phase 2  5 + 15 + 30×0.75 + 10×0.2 + 15×0.1 = 46.00%, a slab 12 days late
//   Parkview Residences       5 + 15 + 30 + 10 + 15 + 15×0.4     = 81.00%, planned ≈ 81%
//   Lekki Pearl               5 + 15×0.5                        = 12.50%, planned ≈ 12.6%
//   Abuja Heights             planning, starting in 30 days      =  0.00%
// Superstructure is 75%, not the spec's 62%: phase % moves in 5% steps (plan §1).

export type MilestoneSeed = {
  name: string
  phase: ProjectPhase
  /** From the run date; negative is in the past. */
  plannedInDays: number
  /** Marked done this many days ago, with one sample certificate. */
  doneDaysAgo?: number
}

export type ProjectSeed = {
  name: string
  company: ParcelSeed['company']
  /** The seeded parcel it's built on (P-0009 → 9). */
  parcelReference: number
  type: ProjectType
  status: ProjectStatus
  plannedUnits?: number
  areas?: string[]
  startDaysAgo: number
  handoverInDays: number
  progress: Partial<Record<ProjectPhase, number>>
  milestones: MilestoneSeed[]
}

export const PROJECT_SEEDS: readonly ProjectSeed[] = [
  {
    name: 'Victoria Gardens Phase 2',
    company: 'victoria',
    parcelReference: 9,
    type: 'residential_estate',
    status: 'in_construction',
    plannedUnits: 60,
    areas: ['Block A', 'Block B', 'Block C'],
    startDaysAgo: 300,
    handoverInDays: 240,
    progress: { site_prep: 100, substructure: 100, superstructure: 75, roofing: 20, mep: 10 },
    milestones: [
      {
        name: 'Site clearance complete',
        phase: 'site_prep',
        plannedInDays: -280,
        doneDaysAgo: 282,
      },
      {
        name: 'Foundations complete',
        phase: 'substructure',
        plannedInDays: -200,
        doneDaysAgo: 198,
      },
      { name: 'Roof slab · Block C', phase: 'roofing', plannedInDays: -12 },
      { name: 'Practical completion', phase: 'handover', plannedInDays: 240 },
    ],
  },
  {
    name: 'Parkview Residences',
    company: 'parkview',
    parcelReference: 15,
    type: 'apartments',
    status: 'in_construction',
    startDaysAgo: 486,
    handoverInDays: 113,
    progress: {
      site_prep: 100,
      substructure: 100,
      superstructure: 100,
      roofing: 100,
      mep: 100,
      finishing: 40,
    },
    milestones: [{ name: 'Practical completion', phase: 'handover', plannedInDays: 113 }],
  },
  {
    name: 'Lekki Pearl',
    company: 'lekki',
    parcelReference: 12,
    type: 'residential_estate',
    status: 'in_construction',
    startDaysAgo: 63,
    handoverInDays: 437,
    progress: { site_prep: 100, substructure: 50 },
    milestones: [{ name: 'Foundations complete', phase: 'substructure', plannedInDays: 20 }],
  },
  {
    name: 'Abuja Heights',
    company: 'victoria',
    parcelReference: 18,
    type: 'mixed_use',
    status: 'planning',
    startDaysAgo: -30,
    handoverInDays: 700,
    progress: {},
    milestones: [],
  },
]
