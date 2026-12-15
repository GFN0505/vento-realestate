import { Link } from '@tanstack/react-router'
import type { OverdueRow } from '@vento/shared'
import {
  DownloadIcon,
  EllipsisIcon,
  FileSignatureIcon,
  LoaderCircleIcon,
  PhoneIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useStatement } from '@/features/payments/statement/use-statement'
import { useOnline } from '@/lib/connection'

/** `tel:` keeps only what a dialler reads: digits and a leading +. */
export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`

/**
 * ⋯ on an overdue row: **Download statement**, **Open subscription**, and **Call** on phones
 * (the card shows Call as a button too).
 */
export function OverdueRowMenu({ row, phone }: { row: OverdueRow; phone: boolean }) {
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
        {phone && row.buyer.phone && (
          <DropdownMenuItem asChild className="max-md:min-h-11">
            <a href={telHref(row.buyer.phone)}>
              <PhoneIcon aria-hidden />
              Call {row.buyer.name}
            </a>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
