import {
  type AuditFieldChange,
  auditDateText,
  auditFieldChanges,
  auditWhat,
  OTHER_DETAILS_CHANGED,
} from './labels'

/*
 * A project's Activity reads one plain sentence per event: "Roof slab · Block C added to
 * Roofing, due 18 Nov 2026", "Superstructure 60% → 75%". Only values that changed are listed
 * under it, starts before ends, and nothing the sentence already says.
 */

type Json = Readonly<Record<string, unknown>> | null

export type ProjectActivityEvent = {
  action: string
  metadata: Json
  before: Json
  after: Json
}

const str = (j: Json, key: string): string | null => {
  const v = j?.[key]
  return typeof v === 'string' && v.trim() !== '' ? v : null
}
const num = (j: Json, key: string): number | null => {
  const v = j?.[key]
  return typeof v === 'number' ? v : null
}

/** The sentence, and which change labels it already covers. */
function sentence(e: ProjectActivityEvent): { text: string; covers: string[] } | null {
  const name = str(e.metadata, 'milestoneName')
  switch (e.action) {
    case 'projects.progress.updated': {
      const phase = str(e.metadata, 'phaseLabel')
      const was = num(e.before, 'percent')
      const now = num(e.after, 'percent')
      if (!phase || was === null || now === null || was === now) return null
      const undone = e.metadata?.undo === true ? ' (undone)' : ''
      return { text: `${phase} ${was}% → ${now}%${undone}`, covers: ['% complete'] }
    }
    case 'projects.milestone.created': {
      const phase = str(e.after, 'phase')
      const due = str(e.after, 'plannedOn')
      if (!name || !phase || !due) return null
      const forecast = str(e.after, 'forecastOn')
      const moved = forecast && forecast !== due ? `, forecast ${auditDateText(forecast)}` : ''
      return {
        text: `${name} added to ${phase}, due ${auditDateText(due)}${moved}`,
        covers: ['Name', 'Phase', 'Planned date', 'Forecast date'],
      }
    }
    case 'projects.milestone.removed': {
      const phase = str(e.before, 'phase')
      return name && phase
        ? { text: `${name} removed from ${phase}`, covers: ['Name', 'Phase', 'Planned date'] }
        : null
    }
    case 'projects.milestone.done': {
      const on = str(e.after, 'doneOn')
      return name && on
        ? { text: `${name} done on ${auditDateText(on)}`, covers: ['Done on'] }
        : null
    }
    default:
      return null
  }
}

const isEnd = (c: AuditFieldChange) => /\bend$/i.test(c.label)

/** The event's sentence and the changes left to list under it. */
export function projectActivityLine(e: ProjectActivityEvent): {
  what: string
  changes: AuditFieldChange[]
} {
  const said = sentence(e)
  const files = num(e.metadata, 'evidenceCount')
  const what =
    said && e.action === 'projects.milestone.done' && files
      ? `${said.text} · ${files === 1 ? '1 file' : `${files} files`}`
      : (said?.text ?? auditWhat(e.action, { targetLabel: null, metadata: e.metadata }))
  const covered = new Set(said?.covers ?? [])
  const changes = auditFieldChanges(e.before, e.after)
    .filter((c) => !covered.has(c.label))
    .filter((c) => c.label === OTHER_DETAILS_CHANGED || c.before !== c.after)
  // Starts before ends; otherwise in the order they were written.
  const ordered = [...changes.filter((c) => !isEnd(c)), ...changes.filter(isEnd)]
  return { what, changes: ordered }
}
