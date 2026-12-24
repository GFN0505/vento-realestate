import { STATEMENT_EMAILS_PER_DAY } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import {
  ChevronDownIcon,
  DownloadIcon,
  FileTextIcon,
  LoaderCircleIcon,
  MailIcon,
  Share2Icon,
} from 'lucide-react'
import { useState } from 'react'
import { canShareFiles } from '@/lib/pdf-share'
import { useStatement } from './use-statement'

type Props = {
  sale: {
    subscriptionId: string
    number: string
    buyerName: string
    /** "t•••@example.com"; null with no email on file (Email to buyer is off). */
    emailMasked: string | null
  }
  /** Sales create or Finance edit (as emailing a letter); the server checks again. */
  canEmail: boolean
  className?: string
}

/**
 * **Statement** on the Payment plan card (Sales slice 7 plan §6): **Download PDF** for anyone who
 * sees the sale, **Share** where the phone can share files, **Email to buyer** for Sales create or
 * Finance edit, after a confirm naming the (masked) address. Off while offline; the button spins
 * while the statement is drawn.
 */
export function StatementMenu({ sale, canEmail, className }: Props) {
  const online = useOnline()
  const statement = useStatement(sale)
  const [confirming, setConfirming] = useState(false)
  const busy = statement.busy !== null
  return (
    <>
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
              disabled={busy || !online || !sale.emailMasked}
              onSelect={() => setConfirming(true)}
              className="max-md:min-h-11"
            >
              <MailIcon aria-hidden />
              {sale.emailMasked ? 'Email to buyer' : 'Email to buyer · No email on file'}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => !open && statement.busy !== 'email' && setConfirming(false)}
        title={`Email statement to ${sale.emailMasked ?? sale.buyerName}?`}
        confirmLabel="Email statement"
        pending={statement.busy === 'email'}
        onConfirm={async () => {
          await statement.email()
          setConfirming(false)
        }}
      >
        {`${sale.buyerName} gets today’s statement of account for ${sale.number}. Up to ${STATEMENT_EMAILS_PER_DAY} statement emails a day.`}
      </ConfirmDialog>
    </>
  )
}
