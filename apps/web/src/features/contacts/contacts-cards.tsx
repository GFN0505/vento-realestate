import { Link } from '@tanstack/react-router'
import { type ContactRow, segmentLabel } from '@vento/shared'
import { ChevronRightIcon } from 'lucide-react'
import { phoneText } from './contact-words'
import { RoleChips } from './role-chips'

/** Phones: one card per contact (name, roles, phone and where they live). A tap opens it. */
export function ContactsCards({ rows }: { rows: readonly ContactRow[] }) {
  return (
    <ul aria-label="Contacts" className="flex flex-col gap-2">
      {rows.map((c) => {
        const facts = [phoneText(c.phone), segmentLabel(c.segment)].filter(Boolean).join(' · ')
        return (
          <li key={c.id}>
            <Link
              to="/contacts/{-$contactId}"
              params={{ contactId: c.id }}
              preload="intent"
              className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-semibold text-sm">{c.name}</span>
                  <RoleChips roles={c.roles} className="shrink-0 justify-end" />
                </span>
                {facts && (
                  <span className="text-muted-foreground text-xs tabular-nums">{facts}</span>
                )}
              </span>
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
