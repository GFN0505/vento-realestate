import {
  documentTypeForStage,
  type LandNextDateQueueItem,
  type LandQueueItem,
  type LandStageQueueItem,
  TITLE_DOCUMENTS,
  type TitleStageType,
} from '@vento/shared'
import { formatDate, formatDayMonth } from '@vento/ui/lib/format'
import { encumbranceLabel } from '@/features/land/encumbrance-words'
import { stageLabel } from '@/features/land/land-words'
import type { HomeQueueItem } from '@/features/shell/home-queue'

/*
 * The Land & legal queue in words (spec "Role homes"): a registry query to answer, a follow-up
 * that's due, a stage with no movement for 90 days, and (slice 2) an encumbrance's hearing or
 * next date. None is ticked off; each leaves when its stage or encumbrance changes.
 */

/** Where the row's one action goes: Update title stage on a stage, or the parcel's claims. */
export type LandQueueTarget = { stage: TitleStageType } | { tab: 'encumbrances' }

export type LandQueueRow = HomeQueueItem & { parcelId: string; open: LandQueueTarget }

export const LAND_QUEUE_LIMIT = 20

/** The one with more at stake first, when two fall on the same day: a sales block leads. */
function impact(item: LandQueueItem): number {
  if (item.kind === 'next_date') return item.blocksSales ? 0 : 3
  return { query: 1, follow_up: 2, stalled: 4 }[item.kind]
}

/** "survey plan", "C of O", "governor's consent": the stage as it reads mid-sentence. */
const stageWord = (type: TitleStageType) => TITLE_DOCUMENTS[documentTypeForStage(type)].word

/** "3 Nov" this year, "3 Nov 2025" before or after it. */
const when = (date: string, today: string) =>
  date.slice(0, 4) === today.slice(0, 4) ? formatDayMonth(date) : formatDate(date)

type Words = Omit<HomeQueueItem, 'key' | 'action'>

function stageWords(item: LandStageQueueItem, today: string): Words {
  switch (item.kind) {
    case 'query':
      return {
        title: "Answer the registry's query",
        meta: `${stageLabel(item.stageType)}, ${item.parcelName}`,
        due: { text: `Queried ${when(item.due, today)}`, tone: 'amber', badge: 'Query' },
      }
    case 'follow_up':
      return {
        title: `Follow up ${stageWord(item.stageType)}`,
        meta: item.parcelName,
        due:
          item.days <= 0
            ? { text: 'Today', tone: 'amber', badge: 'Due' }
            : { text: `Due ${when(item.due, today)}`, tone: 'rose', badge: 'Late' },
      }
    case 'stalled':
      return {
        title: `No movement on ${stageWord(item.stageType)} for ${item.days} days`,
        meta: item.parcelName,
        due: { text: `Since ${when(item.due, today)}`, tone: 'rose', badge: 'Stalled' },
      }
  }
}

/** "Today", "Tomorrow", "In 12 days"; once passed, "Yesterday" or "3 days ago". */
function relative(days: number): string {
  if (days === 0) return 'Today'
  if (days === -1) return 'Tomorrow'
  if (days === 1) return 'Yesterday'
  return days < 0 ? `In ${-days} days` : `${days} days ago`
}

/**
 * "Hearing on 14 Jan" (a court order) or "Next date 20 Dec"; once passed it stays as "Hearing
 * was on 14 Jan · set the next date" until someone updates it (spec question 6). Rose when it
 * blocks sales or has passed.
 */
function nextDateWords(item: LandNextDateQueueItem, today: string): Words {
  const date = when(item.due, today)
  const court = item.encumbranceType === 'court_order'
  const passed = item.days > 0
  const title = passed
    ? `${court ? `Hearing was on ${date}` : `Next date was ${date}`} · set the next date`
    : court
      ? `Hearing on ${date}`
      : `Next date ${date}`
  return {
    title,
    meta: `${encumbranceLabel(item.encumbranceType)}, ${item.parcelName}`,
    due: {
      text: relative(item.days),
      tone: item.blocksSales || passed ? 'rose' : 'amber',
      badge: item.blocksSales ? 'Blocker' : passed ? 'Late' : 'Due',
    },
  }
}

function row(item: LandQueueItem, today: string): LandQueueRow {
  if (item.kind === 'next_date') {
    return {
      key: `next_date:${item.encumbranceId}`,
      action: 'Open parcel',
      parcelId: item.parcelId,
      open: { tab: 'encumbrances' },
      ...nextDateWords(item, today),
    }
  }
  return {
    key: `${item.kind}:${item.stageId}`,
    action: 'Update stage',
    parcelId: item.parcelId,
    open: { stage: item.stageType },
    ...stageWords(item, today),
  }
}

/** Oldest due first, then by impact, then by parcel name; at most 20. */
export function landQueueRows(items: readonly LandQueueItem[], today: string): LandQueueRow[] {
  return [...items]
    .sort(
      (a, b) =>
        a.due.localeCompare(b.due) ||
        impact(a) - impact(b) ||
        a.parcelName.localeCompare(b.parcelName, 'en', { sensitivity: 'base' }),
    )
    .slice(0, LAND_QUEUE_LIMIT)
    .map((item) => row(item, today))
}
