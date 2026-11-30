import {
  DIARY_DELAY_REASON_LABELS,
  DIARY_PHRASES,
  type DiaryDelayReason,
  type DiaryPhraseKey,
  ISSUE_TYPE_LABELS,
  type IssueType,
  SITE_WIDE_AREA,
  timeLostText,
} from '@vento/shared'
import { and, count, eq, isNull, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { diaryEntries, diaryPhotos, projectAreas } from '@/db/schema'
import { areaJoin } from './diary-read'

// The diary in the audit trail's words (plan §7): before and after hold what a person reads
// ("Block C", "Materials · full day", "Concrete pour, Blockwork"), so the audit log's changes
// make sense without the record. Work text is the record itself: it lives in the trail, never in
// logs. Coordinates never enter the trail (it can't be erased): only whether one was recorded.

/** "Materials · full day", "Other · 2 h", or "None". */
export function delayWords(reason: DiaryDelayReason | null, minutes: number | null): string {
  if (!reason || minutes === null) return 'None'
  return `${DIARY_DELAY_REASON_LABELS[reason]} · ${timeLostText(minutes)}`
}

export function phraseWords(keys: readonly string[]): string[] {
  return keys.map((k) => DIARY_PHRASES[k as DiaryPhraseKey] ?? k)
}

/** The entry as the audit trail stores it. */
export async function diaryAuditValues(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  entryId: string,
): Promise<Record<string, unknown>> {
  const [e] = await db
    .select({
      entryOn: diaryEntries.entryOn,
      areaName: projectAreas.name,
      workDone: diaryEntries.workDone,
      workers: diaryEntries.workers,
      delayReason: diaryEntries.delayReason,
      minutesLost: diaryEntries.minutesLost,
      delayNote: diaryEntries.delayNote,
      phraseKeys: diaryEntries.phraseKeys,
      located: sql<boolean>`${diaryEntries.latitude} is not null`,
    })
    .from(diaryEntries)
    .leftJoin(projectAreas, areaJoin)
    .where(and(eq(diaryEntries.organizationId, ctx.organizationId), eq(diaryEntries.id, entryId)))
  if (!e) return {}
  const [photos] = await db
    .select({ n: count() })
    .from(diaryPhotos)
    .where(
      and(
        eq(diaryPhotos.organizationId, ctx.organizationId),
        eq(diaryPhotos.entryId, entryId),
        isNull(diaryPhotos.hiddenAt),
      ),
    )
  return {
    entryOn: e.entryOn,
    siteArea: e.areaName ?? SITE_WIDE_AREA,
    workDone: e.workDone,
    workers: e.workers,
    delay: delayWords(e.delayReason, e.minutesLost),
    ...(e.delayNote ? { delayNote: e.delayNote } : {}),
    phrases: phraseWords(e.phraseKeys),
    photoCount: photos?.n ?? 0,
    locationRecorded: e.located ? 'Yes' : 'No',
  }
}

/** Only the keys whose words changed, for an update's before and after. */
export function changedOnly(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  const b: Record<string, unknown> = {}
  const a: Record<string, unknown> = {}
  for (const k of keys) {
    if (JSON.stringify(before[k]) === JSON.stringify(after[k])) continue
    b[k] = before[k] ?? null
    a[k] = after[k] ?? null
  }
  return { before: b, after: a }
}

/** "Safety issue · Victoria Gardens Phase 2": the audit target of every issue event. */
export function issueTarget(issue: { id: string; type: IssueType; projectName: string }) {
  return {
    type: 'project_issue',
    id: issue.id,
    label: `${ISSUE_TYPE_LABELS[issue.type]} issue · ${issue.projectName}`,
  }
}
