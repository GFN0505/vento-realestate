import { NOTHING_TO_SEND_MESSAGE, type OpeningRound, START_NOT_SET_MESSAGE } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon, SendIcon } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import { balanceChip, balanceText, OPENING_COPY, totalsText } from '../opening-words'

type Props = {
  r: OpeningRound
  balancing: boolean
  onBalance: () => void
  onSend: () => void
}

/** Why **Send for approval** is off, or null when it can go. */
export function sendBlock(r: OpeningRound): string | null {
  if (!r.startOn) return START_NOT_SET_MESSAGE
  if (r.typed.length === 0 && r.workedOut.length === 0) return NOTHING_TO_SEND_MESSAGE
  if (!r.balanced) return balanceText(r)
  return null
}

/** Where the status line's colour comes from: amber while something blocks Send. */
function statusTone(block: string | null, sendable: boolean) {
  if (block === null && sendable) return 'text-status-emerald-fg'
  if (block === START_NOT_SET_MESSAGE || block === NOTHING_TO_SEND_MESSAGE) {
    return 'text-muted-foreground'
  }
  return 'text-status-amber-fg'
}

/**
 * The editor's sticky foot (plan §8): the totals, **Put the difference on opening balance
 * equity** while they differ, and **Send for approval**, off with its reason until balanced. On
 * phones one line and the one next step; the totals stay in the page.
 */
export function OpeningFooter({ r, balancing, onBalance, onSend }: Props) {
  const id = useId()
  const online = useOnline()
  const phone = useMediaQuery(PHONE_QUERY)
  const block = sendBlock(r)
  const sendRef = useRef<HTMLButtonElement>(null)
  // The equity button goes once the lines balance: focus moves on to Send, the next step.
  const balancedByUs = useRef(false)
  useEffect(() => {
    if (balancing) balancedByUs.current = true
    else if (balancedByUs.current) {
      balancedByUs.current = false
      if (r.balanced) sendRef.current?.focus()
    }
  }, [balancing, r.balanced])
  const canBalance = !r.balanced && r.startOn !== null
  const status =
    phone && !r.balanced && r.startOn ? balanceChip(r) : (block ?? OPENING_COPY.balanced)
  const showBalance = canBalance && (!phone || block !== null)
  const showSend = !phone || !showBalance
  return (
    <div className="sticky z-20 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[12px] border bg-background/95 px-4 py-3 shadow-lift backdrop-blur-sm max-md:-mx-1 max-md:bottom-[calc(var(--tabbar-height)+0.5rem)] max-md:flex-col max-md:items-stretch md:bottom-4">
      <p className="min-w-0 flex-1 text-[13px] tabular-nums md:basis-56">
        <span className="text-muted-foreground max-md:hidden">{totalsText(r)}</span>
        <span
          id={id}
          role="status"
          className={cn('block font-semibold', statusTone(block, online), 'max-md:truncate')}
        >
          {status}
        </span>
      </p>
      <div className="flex shrink-0 flex-wrap gap-2 max-md:flex-col">
        {showBalance && (
          <Button
            variant={phone ? 'default' : 'outline'}
            onClick={onBalance}
            disabled={balancing || !online}
            aria-busy={balancing || undefined}
            // A phone's full-width button wraps its long label instead of widening the page.
            className="max-md:h-auto max-md:min-h-11 max-md:whitespace-normal max-md:py-2"
          >
            {balancing && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {OPENING_COPY.balance}
          </Button>
        )}
        {showSend && (
          <Button
            ref={sendRef}
            onClick={onSend}
            disabled={block !== null || !online}
            aria-describedby={block ? id : undefined}
            className="max-md:h-11"
          >
            <SendIcon aria-hidden />
            {OPENING_COPY.send}
          </Button>
        )}
      </div>
    </div>
  )
}
