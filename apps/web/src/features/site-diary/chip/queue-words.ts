import { daysAgoInLagos, formatDayMonth } from '@vento/ui/lib/format'
import { kindsWords } from '../outbox/kind-words'
import { countKinds } from '../outbox/outbox'
import type { SendProgress } from '../outbox/progress'
import type { DiaryEntry, OutboxEntry } from '../outbox/types'

// The queue's words (spec UI copy, Offline): "Diary · Block C" or "Delivery · PO-0007",
// "2 photos · 3.1 MB · saved 08:14", and what each entry is doing.

const time = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Africa/Lagos',
})

export const clockTime = (iso: string) => time.format(new Date(iso))

export function sizeText(bytes: number): string {
  if (bytes < 100_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

/** Above this, the row says how big the entry is. */
export const LARGE_ENTRY_BYTES = 5_000_000

/**
 * The first line of the work done, so two entries for one area can be told apart; for a
 * delivery, who brought what ("BUA Distributors · 1,200 bags Cement 42.5R").
 */
export function entryExcerpt(entry: OutboxEntry): string {
  if (entry.kind === 'goods') return `${entry.label.vendorName} · ${entry.label.summary}`
  return entry.payload.workDone.split('\n')[0]?.trim() ?? ''
}

export function entryTitle(entry: OutboxEntry): string {
  if (entry.kind === 'goods') return `Delivery · ${entry.label.poReference}`
  return `Diary · ${entry.label.areaName ?? 'Site-wide'}`
}

export function entryMeta(
  entry: Pick<OutboxEntry, 'kind' | 'photoCount' | 'bytes' | 'savedAt' | 'label'>,
  now = new Date(),
): string {
  const parts = [entry.label.projectName]
  if (entry.photoCount > 0) {
    parts.push(`${entry.photoCount} photo${entry.photoCount === 1 ? '' : 's'}`)
    // The size only matters when it's big enough to cost real data on a site connection; a
    // delivery's photos are its evidence, so their size always shows.
    if (entry.kind === 'goods' || entry.bytes > LARGE_ENTRY_BYTES) parts.push(sizeText(entry.bytes))
  }
  const day = daysAgoInLagos(entry.savedAt, now)
  const at = clockTime(entry.savedAt)
  const when =
    day === 0 ? at : day === 1 ? `yesterday ${at}` : `${formatDayMonth(entry.savedAt)}, ${at}`
  parts.push(`saved ${when}`)
  return parts.join(' · ')
}

export type EntryState = { text: string; tone: 'muted' | 'amber' | 'rose'; retry: boolean }

/** What the entry is doing, in one line. */
export function entryState(
  entry: Pick<OutboxEntry, 'status' | 'attempts' | 'nextAttemptAt' | 'refusal'>,
  progress: SendProgress | undefined,
  online: boolean,
): EntryState {
  if (entry.status === 'refused') {
    return { text: entry.refusal?.message ?? 'Not sent.', tone: 'rose', retry: false }
  }
  if (entry.status === 'paused') return { text: 'Sign in to sync.', tone: 'amber', retry: false }
  if (progress?.paused) {
    return {
      text: "Upload paused. It will continue when you're back online.",
      tone: 'amber',
      retry: false,
    }
  }
  if (progress?.saving) return { text: 'Saving…', tone: 'muted', retry: false }
  if (progress?.photo && progress.of) {
    return {
      text: `Sending photo ${progress.photo} of ${progress.of}`,
      tone: 'muted',
      retry: false,
    }
  }
  if (!online) return { text: 'Waiting for signal', tone: 'amber', retry: false }
  if (entry.attempts > 0 && entry.nextAttemptAt) {
    return {
      text: `Couldn't send yet. Trying again at ${clockTime(new Date(entry.nextAttemptAt).toISOString())}.`,
      tone: 'amber',
      retry: true,
    }
  }
  return { text: 'Waiting to send', tone: 'muted', retry: false }
}

/**
 * The chip: "2 queued" (amber), "Sign in to sync", or, once anything was refused, "1 not sent"
 * in rose with "1 delivery not sent. Review" spoken, so a refusal is never mistaken for waiting.
 */
export function chipWords(entries: readonly Pick<OutboxEntry, 'status' | 'kind'>[]) {
  if (entries.length === 0) return null
  const what = kindsWords(countKinds(entries.map((e) => e.kind)))
  const n = entries.length
  const refused = entries.filter((e) => e.status === 'refused')
  if (refused.length > 0) {
    const which = kindsWords(countKinds(refused.map((e) => e.kind)))
    return {
      text: `${refused.length} not sent`,
      short: String(n),
      label: `${which} not sent. Review`,
      tone: 'rose' as const,
    }
  }
  if (entries.some((e) => e.status === 'paused')) {
    return {
      text: 'Sign in to sync',
      short: 'Sign in',
      label: `Sign in to sync ${what}`,
      tone: 'amber' as const,
    }
  }
  return {
    text: `${n} queued`,
    short: String(n),
    label: `${what} waiting to sync`,
    tone: 'amber' as const,
  }
}

/** The text an entry holds, for Copy text before removing a refused one. */
export function entryText(entry: Pick<DiaryEntry, 'payload' | 'label'>): string {
  const p = entry.payload
  const lines = [
    `${entry.label.projectName} · ${entry.label.areaName ?? 'Site-wide'} · ${p.entryOn}`,
    p.workDone,
  ]
  lines.push(`Workers: ${p.workers}`)
  if (p.delay) lines.push(`Delay: ${p.delay.reason}${p.delay.note ? ` (${p.delay.note})` : ''}`)
  if (p.issue) lines.push(`Issue (${p.issue.type}): ${p.issue.description}`)
  return lines.join('\n')
}
