import { APPROVAL_COPY, APPROVAL_TEXT_MAX } from '@vento/shared'
import { apiErrorMessage, isHandledElsewhere } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { FieldError } from '@vento/ui/ui/field'
import { Sheet } from '@vento/ui/ui/sheet'
import { Textarea } from '@vento/ui/ui/textarea'
import { CircleAlertIcon, LoaderCircleIcon, ShieldIcon } from 'lucide-react'
import { type ReactNode, useId, useRef, useState } from 'react'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** What would change: "Site engineer: 3 changes", with the changes listed. */
  summary: ReactNode
  /** "Needs approval by Finance, then MD." from `approvals.preview`. */
  chain: string | null
  /** Set when the action would be refused (nobody else can approve a money action). */
  blocked?: string | null
  pending: boolean
  /** The last refusal, shown above the buttons; what was typed stays. */
  error: unknown
  onSend: (reason: string) => void
  /** Above the title: the same icon tile as the sheet it was opened from. */
  lead?: ReactNode
  /** **Why?** starts with this (editable), e.g. the note already written on the sheet below. */
  initialReason?: string
  /** Each change to **Why?**, so the caller can keep it if the sheet is closed or swapped. */
  onReasonChange?: (reason: string) => void
  /**
   * Who approves isn't known yet (`loading`) or couldn't be read (`failed`, with Try again):
   * Send stays off, since the answer decides what Send does.
   */
  chainState?: { status: 'loading' } | { status: 'failed'; onRetry: () => void }
  /** Where focus goes once it closes, when the opener has gone (the record now waits, say). */
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * Send for approval (spec "On the record"): the change, who approves it, and **Why?** (required,
 * up to 500 characters). Nothing changes until the last approver says yes.
 */
export function SendForApprovalSheet({ open, onOpenChange, ...props }: Props) {
  return (
    <Sheet open={open} onOpenChange={(next) => !props.pending && onOpenChange(next)}>
      {open && <SendBody {...props} onCancel={() => onOpenChange(false)} />}
    </Sheet>
  )
}

function SendBody({
  summary,
  chain,
  blocked = null,
  pending,
  error,
  onSend,
  onCancel,
  lead,
  initialReason = '',
  onReasonChange,
  chainState,
  onCloseAutoFocus,
}: Omit<Props, 'open' | 'onOpenChange'> & { onCancel: () => void }) {
  const id = useId()
  const online = useOnline()
  const box = useRef<HTMLTextAreaElement>(null)
  const sendButton = useRef<HTMLButtonElement>(null)
  const [reason, setReason] = useState(initialReason)
  const [missing, setMissing] = useState(false)
  // The server's "Tell the approver why." belongs on the field, not in the banner.
  const reasonError =
    missing || errorReason(error) === 'reason_required' ? APPROVAL_COPY.reasonRequired : null
  const problem =
    error && !isHandledElsewhere(error) && errorReason(error) !== 'reason_required'
      ? apiErrorMessage(error)
      : null

  const send = () => {
    if (pending || blocked || chainState) return
    if (!reason.trim()) {
      setMissing(true)
      box.current?.focus()
      return
    }
    onSend(reason.trim())
  }

  return (
    <SheetFrame
      title={APPROVAL_COPY.sendTitle}
      lead={lead}
      description="Nothing changes until it's approved."
      onCloseAutoFocus={onCloseAutoFocus}
      onOpenAutoFocus={(event) => {
        // The cursor goes in Why? on desktop only; phones keep the keyboard down. Opened again
        // with the reason still there, Send is next (B7 review U5).
        event.preventDefault()
        if (initialReason.trim()) sendButton.current?.focus()
        else if (hasFinePointer()) box.current?.focus()
      }}
      footer={
        <>
          {(problem || blocked) && (
            <Alert variant="destructive" aria-live="polite">
              <CircleAlertIcon aria-hidden />
              <AlertDescription>{blocked ?? problem}</AlertDescription>
            </Alert>
          )}
          {!online && (
            <p role="status" className="text-[13px] text-status-amber-fg">
              {APPROVAL_COPY.sendOffline}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={onCancel}
              disabled={pending}
              className="max-md:h-11"
            >
              Cancel
            </Button>
            <Button
              ref={sendButton}
              type="button"
              onClick={send}
              disabled={pending || blocked !== null || !online || chainState !== undefined}
              aria-busy={pending || undefined}
              className="max-md:h-11 max-md:flex-1"
            >
              {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              {APPROVAL_COPY.sendTitle}
            </Button>
          </div>
        </>
      }
    >
      <div className="flex flex-col gap-3 rounded-[10px] border px-3.5 py-3 text-[13px]">
        {summary}
      </div>
      {chainState?.status === 'loading' && (
        <p className="flex items-center gap-2 text-[13px] text-muted-foreground" role="status">
          <LoaderCircleIcon aria-hidden className="size-4 shrink-0 motion-safe:animate-spin" />
          Checking who approves this…
        </p>
      )}
      {chainState?.status === 'failed' && (
        <Alert variant="destructive" role="status">
          <CircleAlertIcon aria-hidden />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>Who approves this couldn't load. Check your connection and try again.</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={chainState.onRetry}
              className="max-md:h-11"
            >
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {chain && !chainState && (
        <p className="flex items-start gap-2 text-[13px]">
          <ShieldIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {chain}
        </p>
      )}
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
        className="flex flex-col gap-1.5"
      >
        <label htmlFor={`${id}-why`} className="font-semibold text-sm">
          Why?
        </label>
        <Textarea
          ref={box}
          id={`${id}-why`}
          name="reason"
          rows={3}
          required
          maxLength={APPROVAL_TEXT_MAX}
          value={reason}
          placeholder={APPROVAL_COPY.whyPlaceholder}
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? `${id}-error` : undefined}
          onChange={(event) => {
            setReason(event.target.value)
            onReasonChange?.(event.target.value)
            if (event.target.value.trim()) setMissing(false)
          }}
          onKeyDown={(event) => {
            // ⌘↵ sends from the box; a plain Enter is a new line.
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) send()
          }}
        />
        <FieldError id={`${id}-error`} role="alert">
          {reasonError}
        </FieldError>
      </form>
    </SheetFrame>
  )
}
