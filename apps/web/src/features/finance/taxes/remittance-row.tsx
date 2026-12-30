import { Link } from '@tanstack/react-router'
import { dueDateText, type RemittanceRow as Remittance } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { EllipsisIcon, LoaderCircleIcon, MailIcon, Undo2Icon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { CreditNotesPanel } from './credit-notes-panel'
import { takeFocus } from './focus-later'
import {
  RemittanceReversalEnded,
  RemittanceReversalWaiting,
  RemittanceReversedLine,
} from './remittance-reversal-note'
import {
  isReversed,
  noteRange,
  notesState,
  remittanceHead,
  remittanceMeta,
  TAXES_COPY,
} from './taxes-words'
import { useEmailCreditNotes } from './use-credit-notes'

// Underlined on hover only; its hit area grows by padding and negative margin, never the line.
const inlineLink =
  'rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:-my-3 max-md:py-3'
const textLink =
  'rounded-sm font-semibold text-link text-[13px] underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

const NOTE_TONE = {
  cancelled: 'text-muted-foreground',
  sending: 'text-status-blue-fg',
  failed: 'text-status-rose-fg',
  no_email: 'text-status-amber-fg',
  sent: 'text-status-emerald-fg',
  not_sent: 'text-muted-foreground',
} as const

type Props = {
  remittance: Remittance
  entityId: string
  /** Finance create: Email credit notes. */
  canEmail: boolean
  /** Finance edit on a live company: ⋯ Reverse remittance. */
  canReverse: boolean
  /** Accounting view: the entry opens in Journals. */
  canSeeBooks: boolean
  notesOpen: boolean
  onToggleNotes: (open: boolean) => void
  onReverse: () => void
}

/**
 * One remittance (plan §7), two lines: "₦892,000.00 · paid 15 Jan 2027", then muted "Wema Bank
 * ··6789 · ref … · JE-0240 · by Aisha Bello", with ⋯ **Reverse remittance**. A reversal waiting,
 * made or ended sits right under it. Then its credit notes ("WHT-CN-0001 to WHT-CN-0002 · 2
 * emailed") with **Email credit notes** (or **Email the rest**), and **Show credit notes**.
 */
export function RemittanceRow(props: Props) {
  const { remittance: r, canEmail, canReverse, notesOpen, onToggleNotes } = props
  const online = useOnline()
  const email = useEmailCreditNotes()
  const reversed = isReversed(r)
  const notes = notesState(r)
  const panelId = `notes-${r.id}`
  const emailable =
    canEmail &&
    !reversed &&
    r.creditNotes.count > 0 &&
    notes.kind !== 'sent' &&
    notes.kind !== 'sending'
  const emailing = email.isPending && email.variables?.ids === undefined
  const reversible = canReverse && r.reversal === null
  return (
    <li
      data-remittance-row={r.id}
      className="flex flex-col gap-2 py-3 text-[13px] first:pt-0 last:pb-0"
    >
      <div className="flex items-start justify-between gap-3">
        <Lines {...props} />
        {reversible && <More remittance={r} onReverse={props.onReverse} />}
      </div>
      {r.reversal?.state === 'waiting' && (
        <RemittanceReversalWaiting remittanceId={r.id} reversal={r.reversal} />
      )}
      {r.reversal?.state === 'reversed' && <RemittanceReversedLine reversal={r.reversal} />}
      {!r.reversal && r.reversalEnded && <RemittanceReversalEnded ended={r.reversalEnded} />}
      {r.creditNotes.count > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {reversed ? (
            <p className="min-w-0 text-muted-foreground">{notes.text}</p>
          ) : (
            <p className="min-w-0">
              <span className="font-medium">{noteRange(r)}</span>
              <span aria-live="polite" className={cn('ml-1', NOTE_TONE[notes.kind])}>
                · {notes.text}
              </span>
            </p>
          )}
          {emailable && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => email.mutate({ remittanceId: r.id })}
              disabled={email.isPending || !online}
              aria-busy={emailing || undefined}
              title={online ? undefined : TAXES_COPY.emailOffline}
              className="max-md:h-11"
            >
              {emailing ? (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              ) : (
                <MailIcon aria-hidden />
              )}
              {notes.kind === 'no_email'
                ? TAXES_COPY.emailRest
                : notes.kind === 'failed'
                  ? TAXES_COPY.emailAgain
                  : TAXES_COPY.email}
            </Button>
          )}
          <button
            type="button"
            aria-expanded={notesOpen}
            aria-controls={notesOpen ? panelId : undefined}
            onClick={() => onToggleNotes(!notesOpen)}
            className={textLink}
          >
            {notesOpen ? TAXES_COPY.hideNotes : TAXES_COPY.showNotes}
          </button>
        </div>
      )}
      {notesOpen && (
        <CreditNotesPanel id={panelId} remittanceId={r.id} canEmail={canEmail && !reversed} />
      )}
    </li>
  )
}

/** "₦892,000.00 · paid 15 Jan 2027" and, muted, "Wema Bank ··6789 · ref … · JE-0240 · by …". */
function Lines({ remittance: r, entityId, canSeeBooks }: Props) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 tabular-nums">
      <p className="font-medium">{remittanceHead(r)}</p>
      <p className="text-pretty text-muted-foreground">
        {remittanceMeta(r)}
        {r.entry && (
          <>
            {' · '}
            {canSeeBooks ? (
              <Link
                to="/finance/accounting/journals/{-$entryId}"
                params={{ entryId: r.entry.id }}
                search={{ entity: entityId }}
                preload="intent"
                className={inlineLink}
              >
                {r.entry.number}
              </Link>
            ) : (
              r.entry.number
            )}
          </>
        )}
        {` · by ${r.recordedBy}`}
      </p>
    </div>
  )
}

/** ⋯ Reverse remittance; after Cancel request it takes focus back once it shows again. */
function More({ remittance: r, onReverse }: { remittance: Remittance; onReverse: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => takeFocus(`more:${r.id}`, ref.current), [r.id])
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={ref}
        data-remittance-more={r.id}
        aria-label={`More actions for the remittance paid ${dueDateText(r.paidOn)}`}
        className={cn(menuTrigger, 'shrink-0 max-md:size-11')}
      >
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem onSelect={onReverse} className="max-md:min-h-11">
          <Undo2Icon aria-hidden />
          {TAXES_COPY.reverse}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
