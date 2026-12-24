import { Link } from '@tanstack/react-router'
import type { OverdueRow } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import {
  DownloadIcon,
  EllipsisIcon,
  FileSignatureIcon,
  LoaderCircleIcon,
  SendIcon,
} from 'lucide-react'
import { useStatement } from '@/features/payments/statement/use-statement'

/** `tel:` keeps only what a dialler reads: digits and a leading +. */
export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`

/**
 * ⋯ on an overdue row: **Send reminder** to just this buyer (Sales edit), **Download statement**
 * and **Open subscription**. Call is the phone card's own button.
 */
export function OverdueRowMenu({
  row,
  onRemind,
}: {
  row: OverdueRow
  onRemind: ((row: OverdueRow) => void) | null
}) {
  const online = useOnline()
  const statement = useStatement({
    subscriptionId: row.subscriptionId,
    number: row.number,
    buyerName: row.buyer.name,
  })
  const busy = statement.busy !== null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Actions for ${row.buyer.name}`}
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
      <DropdownMenuContent align="end" className="min-w-52">
        {onRemind && (
          <DropdownMenuItem
            disabled={!online}
            onSelect={() => onRemind(row)}
            className="max-md:min-h-11"
          >
            <SendIcon aria-hidden />
            Send reminder
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          disabled={busy || !online}
          onSelect={statement.download}
          className="max-md:min-h-11"
        >
          <DownloadIcon aria-hidden />
          Download statement
        </DropdownMenuItem>
        <DropdownMenuItem asChild className="max-md:min-h-11">
          <Link
            to="/sales/subscriptions/{-$subscriptionId}"
            params={{ subscriptionId: row.subscriptionId }}
            search={(prev) => ({ entity: prev.entity, project: prev.project })}
          >
            <FileSignatureIcon aria-hidden />
            Open subscription
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
