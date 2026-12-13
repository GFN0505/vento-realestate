import type { InstalmentStatus } from '@vento/shared'

const SETTLED: ReadonlySet<InstalmentStatus> = new Set(['paid', 'void'])

/**
 * Which rows a schedule shows at first (PR 6 review): the paid rows before the first open one fold
 * away, then every overdue row and the next due one, filled to `limit` rows. A preview (no
 * statuses) or a plan paid in full starts at the top. A fold of a single row isn't worth a button, so it shows.
 */
export function scheduleWindow(
  rows: readonly { status?: InstalmentStatus }[],
  limit: number,
): { start: number; end: number } {
  const open = rows.findIndex((r) => r.status && !SETTLED.has(r.status))
  // Nothing open (a preview, or all paid): from the top.
  const start = open <= 1 ? 0 : open
  let lastOverdue = -1
  rows.forEach((r, i) => {
    if (r.status === 'overdue') lastOverdue = i
  })
  // Every overdue row, and the one after the last of them (the next due).
  const end = Math.max(start + limit, lastOverdue + 2)
  return { start, end: rows.length - end <= 1 ? rows.length : end }
}
