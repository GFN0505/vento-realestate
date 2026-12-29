import { Link } from '@tanstack/react-router'
import { type BillPayPreview, Decimal, moneyText, WHT_UNVERIFIED_NOTE } from '@vento/shared'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ChevronDownIcon, CircleAlertIcon, TriangleAlertIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { isNoTinNote, noteWarns, PAY_COPY, whtGroups } from './pay-words'

type Props = {
  preview: BillPayPreview | undefined
  /** The answer on screen is for what's typed now. */
  current: boolean
  /** What to fix before there's anything to work out, or null once the amount and day read. */
  idleText: string | null
  /** The next answer is on its way: what's on screen is dimmed meanwhile. */
  loading: boolean
  failed: boolean
  onRetry: () => void
  /** A refusal said under a field (the amount, the day) or read again, rather than here. */
  refusalAtField: boolean
  /** For the no-TIN note's link to their tax details. */
  vendorId: string
}

const BOX = 'flex flex-col gap-2 rounded-[10px] border px-3.5 py-3 text-[13px]'

/**
 * The WHT this payment keeps back, from `payPreview` (plan §7): a line per category, rate and tax
 * office, the notes (no TIN, small company, crossing the limit) in amber when they warn, and
 * whether an accountant has confirmed the rules. A refusal (no rule, no state) replaces it, but
 * only one for what's typed now: an earlier answer's refusal never flashes. Phones show the total
 * with **Show lines**. The sheet's one live region (polite): the figure is read when it lands.
 */
export function PayWhtBlock(props: Props) {
  return (
    <div aria-live="polite" aria-busy={props.loading || undefined}>
      <Content {...props} />
    </div>
  )
}

function Content({
  preview,
  current,
  idleText,
  loading,
  failed,
  onRetry,
  refusalAtField,
  vendorId,
}: Props) {
  const id = useId()
  const phone = useMediaQuery(PHONE_QUERY)
  const [open, setOpen] = useState(false)
  if (idleText !== null) return <p className={cn(BOX, 'text-muted-foreground')}>{idleText}</p>
  if (failed && !preview) {
    return (
      <div className={cn(BOX, 'items-start')}>
        <p>{PAY_COPY.previewError}</p>
        <Button type="button" variant="outline" size="sm" onClick={onRetry} className="max-md:h-11">
          Try again
        </Button>
      </div>
    )
  }
  if (!preview || (!current && preview.refusal)) {
    // The block's final shape, so the footer doesn't move when the figure lands.
    return (
      <div aria-hidden className={BOX}>
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    )
  }
  const refusal = current && !refusalAtField ? preview.refusal : null
  if (refusal) {
    return (
      <p className={cn(BOX, 'flex-row items-start border-status-rose-border bg-status-rose-bg')}>
        <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-rose-fg" />
        <span className="text-pretty">{refusal.message}</span>
      </p>
    )
  }
  const groups = whtGroups(preview.lines)
  const none = new Decimal(preview.wht).isZero()
  const showLines = !phone || open || groups.length < 2
  return (
    <div
      className={cn(BOX, 'bg-muted/40 transition-opacity duration-150', loading && 'opacity-60')}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-semibold">{none ? PAY_COPY.noWht : 'WHT kept back'}</span>
        {!none && (
          <span className="font-semibold tabular-nums">{moneyText(preview.wht, 'NGN')}</span>
        )}
      </div>
      {groups.length > 0 && showLines && (
        <ul id={`${id}-lines`} className="flex flex-col gap-1 text-muted-foreground tabular-nums">
          {groups.map((g) => (
            <li key={g.key} className="text-pretty">
              {g.text}
              {g.to && ` ${g.to}`}
            </li>
          ))}
        </ul>
      )}
      {phone && groups.length > 1 && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-lines`}
          onClick={() => setOpen((o) => !o)}
          className="-ml-1 inline-flex min-h-11 w-fit items-center gap-1 rounded-sm px-1 font-semibold text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              'size-4 transition-transform motion-reduce:transition-none',
              open && 'rotate-180',
            )}
          />
          {open ? PAY_COPY.hideLines : PAY_COPY.showLines}
        </button>
      )}
      {preview.notes.map((note) => (
        <Note key={note} note={note} vendorId={vendorId} />
      ))}
      {!preview.verified && <p className="text-muted-foreground text-xs">{WHT_UNVERIFIED_NOTE}</p>}
    </div>
  )
}

/** A note: amber when it warns; the no-TIN one links to the vendor's tax details (plan §7). */
function Note({ note, vendorId }: { note: string; vendorId: string }) {
  if (!noteWarns(note)) return <p className="text-pretty text-muted-foreground">{note}</p>
  return (
    <p className="flex items-start gap-1.5 font-medium text-status-amber-fg">
      <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="text-pretty">
        {note}
        {isNoTinNote(note) && (
          <>
            {' '}
            <Link
              to="/vendors/{-$vendorId}"
              params={{ vendorId }}
              search={{ sheet: 'tax' }}
              className="rounded-sm text-link underline underline-offset-4 outline-hidden hover:text-link-hover focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              {PAY_COPY.addTin}
            </Link>
          </>
        )}
      </span>
    </p>
  )
}
