import type { ApplicationRow } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { EllipsisIcon, LinkIcon, LoaderCircleIcon, XCircleIcon } from 'lucide-react'
import { APPLICATIONS_COPY, canSendAgain, canWithdraw } from './applications-words'

export type RowActionProps = {
  /** null: this person can't send forms, so a row has no actions. */
  actions: {
    busy: string | null
    sendAgain: (row: ApplicationRow) => void
    withdraw: (row: ApplicationRow) => void
  } | null
}

/** ⋯ on a row with a link still to act on: **Send again**, **Withdraw link**. Nothing otherwise. */
export function RowActions({ row, actions }: { row: ApplicationRow } & RowActionProps) {
  const online = useOnline()
  if (!actions || !canSendAgain(row)) return null
  const busy = actions.busy === row.id
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Actions for ${row.number}`}
          aria-busy={busy || undefined}
          className="relative z-10 max-md:size-11"
        >
          {busy ? (
            <LoaderCircleIcon aria-hidden className="animate-spin" />
          ) : (
            <EllipsisIcon aria-hidden />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuItem
          disabled={actions.busy !== null || !online}
          onSelect={() => actions.sendAgain(row)}
          className="max-md:min-h-11"
        >
          <LinkIcon aria-hidden />
          {APPLICATIONS_COPY.sendAgain}
        </DropdownMenuItem>
        {canWithdraw(row) && (
          <DropdownMenuItem
            variant="destructive"
            disabled={actions.busy !== null || !online}
            onSelect={() => actions.withdraw(row)}
            className="max-md:min-h-11"
          >
            <XCircleIcon aria-hidden />
            {APPLICATIONS_COPY.withdraw}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
