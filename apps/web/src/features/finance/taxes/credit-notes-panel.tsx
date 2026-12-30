import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type CreditNoteRow, moneyText } from '@vento/shared'
import { StatusBadge, type StatusTone } from '@vento/ui/components/status-badge'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDate } from '@vento/ui/lib/format'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { DownloadIcon, LoaderCircleIcon, MailIcon } from 'lucide-react'
import { useState } from 'react'
import { CREDIT_NOTES_PAGE_SIZE, creditNotesQuery } from './taxes-queries'
import { TAXES_COPY } from './taxes-words'
import { useDownloadNote, useEmailCreditNotes } from './use-credit-notes'

const addLink =
  'inline-flex min-h-11 items-center rounded-sm px-1 font-semibold text-link text-[13px] underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8'

type Props = {
  remittanceId: string
  id: string
  /** Finance create, and the remittance isn't reversed: Email on each note. */
  canEmail: boolean
}

const STATE: Readonly<
  Record<CreditNoteRow['email'], { tone: StatusTone; text: (n: CreditNoteRow) => string }>
> = {
  sent: {
    tone: 'emerald',
    text: (n) => (n.emailedAt ? `Emailed ${formatDate(n.emailedAt)}` : 'Emailed'),
  },
  queued: { tone: 'blue', text: () => 'Sending…' },
  no_email: { tone: 'amber', text: () => 'No email address' },
  failed: { tone: 'rose', text: () => 'Couldn’t send' },
  not_sent: { tone: 'slate', text: () => 'Not emailed' },
}

function badgeOf(n: CreditNoteRow) {
  if (n.cancelled) return { tone: 'rose' as const, text: 'Cancelled' }
  const s = STATE[n.email]
  return { tone: s.tone, text: s.text(n) }
}

/**
 * A remittance's credit notes (plan §7 "Show credit notes"): number, vendor, the WHT, where its
 * email stands, and **Download** and **Email** on each. Sending ones are read again until sent.
 */
export function CreditNotesPanel({ remittanceId, id, canEmail }: Props) {
  const [page, setPage] = useState(1)
  const notes = useQuery(creditNotesQuery(remittanceId, page))
  const data = notes.data
  const online = useOnline()
  const email = useEmailCreditNotes()
  const pdf = useDownloadNote()
  if (notes.isError && !data) {
    return (
      <div id={id} className="flex flex-col items-start gap-2 text-[13px]">
        <p role="alert" className="text-muted-foreground">
          {TAXES_COPY.notesError}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void notes.refetch()}
          disabled={notes.isFetching}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </div>
    )
  }
  if (!data) {
    return (
      <div id={id} aria-hidden className="flex flex-col gap-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    )
  }
  return (
    <div id={id} className="flex flex-col gap-2">
      <ul aria-label="Credit notes" className="flex flex-col divide-y rounded-lg border">
        {data.items.map((n) => {
          const badge = badgeOf(n)
          const emailing = email.isPending && email.variables?.ids?.[0] === n.id
          return (
            <li
              key={n.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-[13px]"
            >
              <span className="flex min-w-0 flex-1 basis-48 flex-col">
                <span className={n.cancelled ? 'font-medium line-through' : 'font-medium'}>
                  {n.number}
                </span>
                {/* The vendor gives way; the amount never does. */}
                <span className="flex min-w-0 text-muted-foreground">
                  <span className="truncate" title={n.vendor}>
                    {n.vendor}
                  </span>
                  <span className="shrink-0 whitespace-nowrap tabular-nums">
                    &nbsp;· {moneyText(n.wht, 'NGN')}
                  </span>
                </span>
              </span>
              <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>
              {n.email === 'no_email' && !n.cancelled && (
                <Link
                  to="/vendors/{-$vendorId}"
                  params={{ vendorId: n.vendorId }}
                  preload="intent"
                  aria-label={`${TAXES_COPY.addEmail} for ${n.vendor}`}
                  className={addLink}
                >
                  {TAXES_COPY.addEmail}
                </Link>
              )}
              <span className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void pdf.download(n.id)}
                  disabled={pdf.busy !== null}
                  aria-busy={pdf.busy === n.id || undefined}
                  aria-label={`${TAXES_COPY.download} ${n.number}`}
                  className="max-md:h-11"
                >
                  {pdf.busy === n.id ? (
                    <LoaderCircleIcon aria-hidden className="animate-spin" />
                  ) : (
                    <DownloadIcon aria-hidden />
                  )}
                  {TAXES_COPY.download}
                </Button>
                {canEmail && !n.cancelled && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => email.mutate({ remittanceId, ids: [n.id] })}
                    disabled={email.isPending || !online || n.email === 'queued'}
                    aria-busy={emailing || undefined}
                    aria-label={`${TAXES_COPY.emailOne} ${n.number}`}
                    title={online ? undefined : TAXES_COPY.emailOffline}
                    className="max-md:h-11"
                  >
                    {emailing ? (
                      <LoaderCircleIcon aria-hidden className="animate-spin" />
                    ) : (
                      <MailIcon aria-hidden />
                    )}
                    {TAXES_COPY.emailOne}
                  </Button>
                )}
              </span>
            </li>
          )
        })}
      </ul>
      <TeamPagination
        page={page}
        pageSize={CREDIT_NOTES_PAGE_SIZE}
        total={data.total}
        onPage={setPage}
      />
    </div>
  )
}
