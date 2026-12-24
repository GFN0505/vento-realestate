import { Link } from '@tanstack/react-router'
import type { ApplicationDetail } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDayMonth } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { LinkIcon, LoaderCircleIcon, XCircleIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { CARD } from '@/features/contacts/contact-cards'
import { keepList } from '../applications-search'
import { APPLICATIONS_COPY } from '../applications-words'
import type { useLinkActions } from '../use-link-actions'
import { erasedLine, outcomeLine, REVIEW_COPY, sentLine } from './review-words'

type Props = { a: ApplicationDetail; links: ReturnType<typeof useLinkActions> }

/**
 * Where a link stands when there's nothing to accept: waiting to be filled in, run out,
 * withdrawn, replaced, declined or erased, with **Send again** and **Withdraw link** while they
 * work (the server's `can`).
 */
export function StatusPanel({ a, links }: Props) {
  const online = useOnline()
  const [asking, setAsking] = useState(false)
  const withdrawRef = useRef<HTMLButtonElement>(null)
  const busy = links.busy === a.id
  const outcome = outcomeLine(a)
  const erased = erasedLine(a)
  const note = a.status === 'declined' ? a.decision?.note : null
  const name = a.prospect?.name ?? a.applicant?.name ?? null
  return (
    <section aria-label="Status" className={CARD}>
      {a.status === 'sent' && (
        <p className="font-semibold text-[13px]">
          {name ? `${name} hasn't filled it in yet.` : REVIEW_COPY.waiting}
        </p>
      )}
      {a.status === 'expired' && (
        <p className="font-semibold text-[13px]">
          The link expired on {formatDayMonth(a.expiresAt)}.
          {name ? ` ${name} didn't fill it in.` : ''}
        </p>
      )}
      {outcome && <p className="font-semibold text-[13px]">{outcome}</p>}
      {note && <p className="text-[13px] text-muted-foreground">“{note}”</p>}
      {erased && <p className="text-[13px] text-muted-foreground">{erased}</p>}
      <p className="text-[13px] text-muted-foreground tabular-nums">{sentLine(a)}</p>
      {a.replaces && (
        <p className="text-[13px] text-muted-foreground">
          Sent again for{' '}
          <Link
            to="/sales/applications/{-$applicationId}"
            params={{ applicationId: a.replaces.id }}
            search={keepList}
            className="rounded-sm text-link underline underline-offset-4 outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
          >
            {a.replaces.number}
          </Link>
        </p>
      )}
      {a.replacedBy && (
        <Button asChild variant="outline" className="self-start max-md:h-11">
          <Link
            to="/sales/applications/{-$applicationId}"
            params={{ applicationId: a.replacedBy.id }}
            search={keepList}
          >
            Open {a.replacedBy.number}
          </Link>
        </Button>
      )}
      {(a.can.resend || a.can.withdraw) && (
        <div className="flex flex-col gap-2 sm:flex-row">
          {a.can.resend && (
            <Button
              // A live link may still be used: sending again is the quieter choice then.
              variant={a.status === 'sent' ? 'outline' : 'default'}
              onClick={() => void links.sendAgain(a)}
              disabled={links.busy !== null || !online}
              aria-busy={busy || undefined}
              className="max-md:h-11"
            >
              {busy ? (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              ) : (
                <LinkIcon aria-hidden />
              )}
              {APPLICATIONS_COPY.sendAgain}
            </Button>
          )}
          {a.can.withdraw && (
            <Button
              ref={withdrawRef}
              variant="outline"
              onClick={() => setAsking(true)}
              disabled={links.busy !== null || !online}
              className="max-md:h-11"
            >
              <XCircleIcon aria-hidden />
              {APPLICATIONS_COPY.withdraw}
            </Button>
          )}
        </div>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`Withdraw the ${a.number} link?`}
        confirmLabel={APPLICATIONS_COPY.withdraw}
        destructive
        returnFocus={withdrawRef}
        onConfirm={() => {
          void links.withdraw(a)
          setAsking(false)
        }}
      >
        It stops working at once{name ? ` and ${name} can't use it` : ''}. You can send a new one.
      </ConfirmDialog>
    </section>
  )
}
