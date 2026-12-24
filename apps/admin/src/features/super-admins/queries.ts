import { consoleOrpc } from '@/lib/console-client'

/**
 * The first page only, at the largest size: Vento has a handful of super-admins, so one page
 * holds them all, newest first. A pager is needed only past 100.
 */
export const superAdminsQuery = () =>
  consoleOrpc.console.superAdmins.list.queryOptions({ input: { page: 1, pageSize: 100 } })

/** Open staff invitations (at most 5), and expired ones from the last 30 days. */
export const invitationsQuery = () => consoleOrpc.console.superAdmins.invitations.queryOptions()

/** "Tunde Bello" → "Tunde" (spec: **Remove Tunde**). */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

const when = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Africa/Lagos',
})

/** "29 Nov 2026, 14:30" (Lagos), as the spec writes an invitation's expiry. */
export function formatDateTime(iso: string): string {
  return when.format(new Date(iso)).replace(' at ', ', ')
}
