import type { AskRecordKind } from '@vento/shared'
import type { ActivityRows } from '@/modules/audit/activity-rows'
import { parcelActivityRows } from '@/modules/land/land-activity.service'
import { parcelContactNames, parcelContactPhrases } from '@/modules/land/parcel-contact-names'
import { projectActivityRows } from '@/modules/projects/project-activity.service'
import {
  projectContactNames,
  projectContactPhrases,
} from '@/modules/projects/project-contact-names'
import { historyBasis, periodWords } from './format'
import { eventsOf, MAX_EVENTS, restOf } from './history'
import type { ToolContext } from './parts'
import type { FoundParcel, FoundProject } from './records-places'

// record_lookup's parcel_history and project_history (plan ask-brick-2 §6, PR 2): what happened
// to one parcel or project, as its Activity tab shows it, through the tab's own rows
// (`parcelActivityRows` after the Land visibility rules; `projectActivityRows` with its Sales
// filter). The record's contacts (seller, claimants, lawyers; vendors, site contacts) and whole
// phrases (the parcel's name and its parts; a project's linked parcels') are read only to clean
// them out of reasons. A parcel is named by its reference, never its name.

type Period = { from?: string; to?: string }

/** The newest 20 events, the rest counted, with the period's words and the basis line. */
async function history(
  ctx: ToolContext,
  kind: AskRecordKind,
  record: string,
  read: () => Promise<ActivityRows>,
  names: () => Promise<string[]>,
  phrases: () => Promise<string[]>,
  period: Period,
) {
  const { rows, total } = await read()
  const words = periodWords(period, ctx.today)
  // Both pages say money in naira (projects-labels `naira()`); parcels have no money fields.
  const { events, more } = eventsOf({
    kind,
    rows,
    total,
    names: await names(),
    phrases: await phrases(),
    currency: 'NGN',
    endingNote: null,
    features: ctx.features,
  })
  return {
    period: words,
    events,
    more,
    ...restOf(more, record),
    basis: historyBasis(events.length, more, record, words),
  }
}

export async function parcelHistory(ctx: ToolContext, parcel: FoundParcel, period: Period) {
  const h = await history(
    ctx,
    'parcel',
    parcel.reference,
    () => parcelActivityRows(ctx, { id: parcel.id, limit: MAX_EVENTS, offset: 0, ...period }),
    () => parcelContactNames(ctx, parcel.id),
    () => parcelContactPhrases(ctx, parcel.id),
    period,
  )
  return {
    record: parcel.reference,
    company: parcel.company,
    ...h,
    link: ctx.links.mint('parcel', {
      label: `${parcel.reference} · Activity`,
      params: { parcelId: parcel.id },
      // `tab` opens Activity below 1024 px; `activity` scrolls to it and focuses its heading.
      search: { tab: 'activity', activity: '1' },
      scope: { entity: parcel.entityId },
    }),
  }
}

export async function projectHistory(ctx: ToolContext, project: FoundProject, period: Period) {
  const h = await history(
    ctx,
    'project',
    project.name,
    () => projectActivityRows(ctx, { id: project.id, limit: MAX_EVENTS, offset: 0, ...period }),
    () => projectContactNames(ctx, project.id),
    () => projectContactPhrases(ctx, project.id),
    period,
  )
  return {
    record: project.name,
    ...h,
    link: ctx.links.mint('project', {
      label: `${project.name} · Activity`,
      params: { projectId: project.id },
      search: { tab: 'activity', activity: '1' },
      scope: { entity: project.entityId, project: project.id },
    }),
  }
}
