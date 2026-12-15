import {
  ChevronDownIcon,
  DownloadIcon,
  FileTextIcon,
  LoaderCircleIcon,
  MailIcon,
  Share2Icon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useOnline } from '@/lib/connection'
import { canShareFiles } from '@/lib/pdf-share'
import { cn } from '@/lib/utils'
import { useStatement } from './use-statement'

type Props = {
  sale: { subscriptionId: string; number: string; buyerName: string }
  /** Sales create or Finance edit (as emailing a letter); the server checks again. */
  canEmail: boolean
  className?: string
}

/**
 * **Statement** on the Payment plan card (Sales slice 7 plan §6): **Download PDF** for anyone who
 * sees the sale, **Share** where the phone can share files, **Email to buyer** for Sales create or
 * Finance edit. Off while offline; the button spins while the statement is drawn.
 */
export function StatementMenu({ sale, canEmail, className }: Props) {
  const online = useOnline()
  const statement = useStatement(sale)
  const busy = statement.busy !== null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          aria-busy={busy || undefined}
          className={cn('max-md:h-11', className)}
        >
          {busy ? (
            <LoaderCircleIcon aria-hidden className="animate-spin" />
          ) : (
            <FileTextIcon aria-hidden />
          )}
          Statement
          <ChevronDownIcon aria-hidden className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem
          disabled={busy || !online}
          onSelect={statement.download}
          className="max-md:min-h-11"
        >
          <DownloadIcon aria-hidden />
          Download PDF
        </DropdownMenuItem>
        {canShareFiles() && (
          <DropdownMenuItem
            disabled={busy || !online}
            onSelect={statement.share}
            className="max-md:min-h-11"
          >
            <Share2Icon aria-hidden />
            Share
          </DropdownMenuItem>
        )}
        {canEmail && (
          <DropdownMenuItem
            disabled={busy || !online}
            onSelect={statement.email}
            className="max-md:min-h-11"
          >
            <MailIcon aria-hidden />
            Email to buyer
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
