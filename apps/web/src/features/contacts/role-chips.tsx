import { CONTACT_ROLE_LABELS, type ContactRole } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import type { ReactNode } from 'react'

const CHIP =
  'inline-flex items-center rounded-full border bg-muted/60 px-2 py-px font-semibold text-muted-foreground text-xs leading-5'

/** A quiet fact chip: a role, or where someone lives ("Diaspora · UK"). */
export function FactChip({ children }: { children: ReactNode }) {
  return <span className={CHIP}>{children}</span>
}

/** A contact's roles as quiet chips ("Buyer", "Vendor"): facts, not statuses, so no colour. */
export function RoleChips({
  roles,
  className,
}: {
  roles: readonly ContactRole[]
  className?: string
}) {
  return (
    <span className={cn('flex flex-wrap gap-1', className)}>
      {roles.map((role) => (
        <FactChip key={role}>{CONTACT_ROLE_LABELS[role]}</FactChip>
      ))}
    </span>
  )
}
