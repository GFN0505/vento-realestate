import {
  addDays,
  type DiaryDelayReason,
  type DiaryPhraseKey,
  type IssueType,
  isSunday,
} from '@vento/shared'

// The golden thread's site diary (plan §10), counted back from the run day so the queue and
// tiles always read the same:
//   Victoria Gardens Phase 2  Halima's last 14 days (Mon–Sat), Blocks A–C, 30–45 workers; two
//                             entries saved offline (6 and 9 hours before they synced); a
//                             two-day materials delay (a full day each); one entry logged a day
//                             late; an open safety issue raised 3 days ago with a photo; a
//                             quality issue Kunle resolved. Nothing yet today; one yesterday.
//   Lekki Pearl               two old entries, none yesterday ("No diary yesterday").
//   Parkview Residences       yesterday's and today's entries, so *On site today* has numbers.

export type DiarySeedProject = 'Victoria Gardens Phase 2' | 'Parkview Residences' | 'Lekki Pearl'

export type DiarySeed = {
  /** Fixed per spec, so a rerun replays rather than adds (decision 0031). */
  clientId: string
  project: DiarySeedProject
  author: 'halima' | 'kunle'
  /** The day it's for, counted back from the run day. */
  daysAgo: number
  /** Saved this many days after the day it's for ("Logged on 2 Dec for 30 Nov"). */
  loggedLate?: number
  area: string | null
  workers: number
  workDone: string
  phraseKeys: DiaryPhraseKey[]
  delay?: { reason: DiaryDelayReason; minutesLost: number }
  /** Saved on the phone this many hours before it reached Vento. */
  queuedHours?: number
  photos?: number
  issue?: { type: IssueType; description: string; withPhoto?: boolean; resolvedByKunle?: boolean }
}

const clientId = (n: number) => `5eed0d1a-0000-4000-8000-${String(n).padStart(12, '0')}`

const WORK: { text: string; keys: DiaryPhraseKey[] }[] = [
  { text: 'Concrete pour on the first-floor slab', keys: ['concrete_pour'] },
  { text: 'Blockwork to the second floor, east side', keys: ['blockwork'] },
  { text: 'Rebar fixing for the roof beams', keys: ['rebar_fixing'] },
  {
    text: 'Formwork struck and cleaned; materials delivered',
    keys: ['formwork', 'materials_delivered'],
  },
  { text: 'Plastering of the ground-floor flats', keys: ['plastering'] },
]

const AREAS = ['Block A', 'Block B', 'Block C']

/** Working days (Mon–Sat) from 1 to 14 days before `today`, newest first. */
function workingDaysAgo(today: string): number[] {
  return Array.from({ length: 14 }, (_, i) => i + 1).filter((d) => !isSunday(addDays(today, -d)))
}

function victoriaGardens(today: string): DiarySeed[] {
  const days = workingDaysAgo(today)
  // Two consecutive working days at least 4 days back carry the materials delay.
  const delayStart = days.findIndex((d, i) => d >= 4 && days[i + 1] === d + 1)
  const delayed = new Set(delayStart >= 0 ? [days[delayStart], days[delayStart + 1]] : [])
  return days.map((daysAgo, i): DiarySeed => {
    const work = WORK[i % WORK.length] ?? { text: 'Site work', keys: [] }
    const seed: DiarySeed = {
      clientId: clientId(100 + daysAgo),
      project: 'Victoria Gardens Phase 2',
      author: 'halima',
      daysAgo,
      area: AREAS[i % AREAS.length] ?? null,
      workers: 30 + ((daysAgo * 7) % 16),
      workDone: work.text,
      phraseKeys: work.keys,
      // The last three entries have two photos each.
      ...(i < 3 && { photos: 2 }),
    }
    if (delayed.has(daysAgo)) {
      seed.delay = { reason: 'materials', minutesLost: 480 }
      seed.workDone = 'Waiting for cement; blockwork stopped'
      seed.phraseKeys = []
    }
    if (i === 1) seed.queuedHours = 6
    if (i === 4) seed.queuedHours = 9
    if (i === 5) seed.loggedLate = 1
    if (i === days.length - 2) {
      seed.issue = {
        type: 'quality',
        description: 'Honeycombing on column C4',
        resolvedByKunle: true,
      }
    }
    return seed
  })
}

/** The open safety issue: raised 3 days ago on Block B, with a photo. */
function safetyIssue(): DiarySeed {
  return {
    clientId: clientId(1),
    project: 'Victoria Gardens Phase 2',
    author: 'halima',
    daysAgo: 3,
    area: 'Block B',
    workers: 38,
    workDone: 'Scaffold check before the second-floor blockwork',
    phraseKeys: ['inspection_passed'],
    photos: 2,
    issue: {
      type: 'safety',
      description: 'Scaffold on Block B missing toe boards',
      withPhoto: true,
    },
  }
}

export function diarySeeds(today: string): DiarySeed[] {
  return [
    ...victoriaGardens(today),
    safetyIssue(),
    {
      clientId: clientId(201),
      project: 'Lekki Pearl',
      author: 'kunle',
      daysAgo: 9,
      area: null,
      workers: 18,
      workDone: 'Excavation for the foundations, gridlines A–D',
      phraseKeys: ['excavation'],
    },
    {
      clientId: clientId(202),
      project: 'Lekki Pearl',
      author: 'kunle',
      daysAgo: 8,
      area: null,
      workers: 21,
      workDone: 'Blinding concrete for the strip foundations',
      phraseKeys: ['concrete_pour'],
    },
    {
      clientId: clientId(300),
      project: 'Parkview Residences',
      author: 'kunle',
      daysAgo: 1,
      area: null,
      workers: 27,
      workDone: 'Tiling in the show flats',
      phraseKeys: [],
    },
    {
      clientId: clientId(301),
      project: 'Parkview Residences',
      author: 'kunle',
      daysAgo: 0,
      area: null,
      workers: 26,
      workDone: 'Tiling in the show flats; diesel delivered',
      phraseKeys: ['diesel_delivered'],
    },
    {
      clientId: clientId(302),
      project: 'Parkview Residences',
      author: 'kunle',
      daysAgo: 0,
      area: null,
      workers: 28,
      workDone: 'Painting the stairwells; afternoon count',
      phraseKeys: [],
      delay: { reason: 'power', minutesLost: 120 },
    },
  ]
}
