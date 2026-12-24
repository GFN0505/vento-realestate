import { Link } from '@tanstack/react-router'
import { CONTACT_KIND_LABELS, type ContactRow, countryName, segmentLabel } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { phoneText } from './contact-words'
import { RoleChips } from './role-chips'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[60px] px-3 align-middle first:pl-5 last:pr-5'
const none = <span className="text-muted-foreground">—</span>

/**
 * The directory (pattern: list): Name (kind under it) · Roles · Phone · Email (from 1024 px) ·
 * Country. The name is a link (keyboard and preload); the whole row opens the profile.
 */
export function ContactsTable({ rows }: { rows: readonly ContactRow[] }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Contacts</caption>
        <colgroup>
          <col />
          <col className="w-[18%]" />
          <col className="w-[18%]" />
          <col className="hidden lg:table-column lg:w-[24%]" />
          <col className="w-[16%]" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Name
            </th>
            <th scope="col" className={th}>
              Roles
            </th>
            <th scope="col" className={th}>
              Phone
            </th>
            <th scope="col" className={cn(th, 'max-lg:hidden')}>
              Email
            </th>
            <th scope="col" className={th}>
              Country
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((c) => (
            <tr key={c.id} className="relative transition-colors hover:bg-muted/50">
              <td className={td}>
                <Link
                  to="/contacts/{-$contactId}"
                  params={{ contactId: c.id }}
                  preload="intent"
                  title={c.name}
                  // The link covers the row (after:inset-0), so a click anywhere opens it.
                  className="block max-w-full truncate rounded-sm font-semibold outline-hidden after:absolute after:inset-0 hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {c.name}
                </Link>
                <span className="block truncate text-muted-foreground text-xs">
                  {CONTACT_KIND_LABELS[c.kind]}
                </span>
              </td>
              <td className={td}>
                <RoleChips roles={c.roles} />
              </td>
              <td className={cn(td, 'truncate tabular-nums')}>{phoneText(c.phone) ?? none}</td>
              <td className={cn(td, 'truncate max-lg:hidden')} title={c.email ?? undefined}>
                {c.email ?? none}
              </td>
              <td className={td}>
                {c.country ? (
                  <>
                    <span className="block truncate">{countryName(c.country)}</span>
                    <span className="block truncate text-muted-foreground text-xs">
                      {segmentLabel(c.segment)}
                    </span>
                  </>
                ) : (
                  none
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
