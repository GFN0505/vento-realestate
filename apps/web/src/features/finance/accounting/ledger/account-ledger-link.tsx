import { Link } from '@tanstack/react-router'
import { monthEndOf, monthStartOf } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import type { ReactNode } from 'react'
import { LEDGER } from './ledger-route'

type Props = {
  entityId: string
  accountId: string
  /** The day the reader came from: the ledger opens on its month. */
  on: string
  children: ReactNode
  className?: string
}

/** An account's name, opening its ledger in the company for the month of `on`. */
export function AccountLedgerLink({ entityId, accountId, on, children, className }: Props) {
  return (
    <Link
      to={LEDGER}
      search={{ entity: entityId, account: accountId, from: monthStartOf(on), to: monthEndOf(on) }}
      preload="intent"
      className={cn(
        'rounded-sm outline-hidden hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring',
        className,
      )}
    >
      {children}
    </Link>
  )
}
