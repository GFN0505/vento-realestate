import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { buttonVariants } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CircleCheckIcon } from 'lucide-react'
import { type ReactNode, useId } from 'react'

export type QueueTone = 'rose' | 'amber' | 'slate'

/** One thing a person should do, in words: what, on what, and when. */
export type HomeQueueItem = {
  key: string
  /** "Answer the registry's query" */
  title: string
  /** "Governor's consent, Plot 22" */
  meta: string
  /** "Queried 3 Nov", in the tone of how urgent it is. */
  /** `badge` is left out where the row's own words already say it (a refund's "left of"). */
  due: { text: string; tone: QueueTone; badge?: string }
  /** The button's verb: "Update stage". */
  action: string
}

export type QueueLinkProps = { className: string; 'aria-label': string; children: ReactNode }

type Props<T extends HomeQueueItem> = {
  items: readonly T[]
  /** The item's one action, as the module's own typed link: `<Link to=… {...props} />`. */
  renderLink: (item: T, props: QueueLinkProps) => ReactNode
  empty?: string
  /**
   * The action reads as a button on phones too, below the row's words, and the whole row is
   * the link everywhere (Sales' queue, UI review).
   */
  actionAlways?: boolean
} & FrameProps

type FrameProps = {
  /** "Your queue" on a role home; "Needs attention" on the executive home. */
  title?: string
  /** Beside the title on desktop: "Sorted by due date, then impact", "2 open". */
  aside?: ReactNode
}

const DUE_TEXT = {
  rose: 'text-status-rose-fg',
  amber: 'text-status-amber-fg',
  slate: 'text-muted-foreground',
} as const
/** A small filled dot: how urgent, beside the due text (never colour alone). */
const DOT = {
  rose: 'bg-status-rose',
  amber: 'bg-status-amber',
  slate: 'bg-status-slate',
} as const

// Desktop: an outline button at the row's end. Phones (board HomeLandMobile): the whole card is
// the link; the button's words stay its accessible name and its focus ring outlines the card.
const linkClass = cn(
  buttonVariants({ variant: 'outline', size: 'sm' }),
  'shrink-0 max-md:absolute max-md:inset-0 max-md:z-10 max-md:h-auto max-md:rounded-[14px] max-md:border-0 max-md:bg-transparent max-md:text-transparent max-md:shadow-none max-md:hover:bg-transparent',
)

const alwaysClass = cn(
  buttonVariants({ variant: 'outline', size: 'sm' }),
  'shrink-0 after:absolute after:inset-0 after:rounded-[14px] md:after:rounded-none max-md:h-11 max-md:basis-full',
)

/**
 * A role home's queue (board HomeLand "Your queue"): sorted by due date, then impact, by the
 * module. Items aren't ticked off; they leave when the record they're about changes.
 */
export function HomeQueue<T extends HomeQueueItem>({
  items,
  renderLink,
  empty = "You're clear for today.",
  title = 'Your queue',
  aside,
  actionAlways = false,
}: Props<T>) {
  return (
    <QueueFrame title={title} aside={aside}>
      {items.length === 0 ? (
        <p className="flex items-center gap-3 rounded-[14px] border bg-card px-4 py-6 text-[13px] text-muted-foreground md:justify-center md:rounded-none md:border-0 md:py-9">
          <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-status-emerald" />
          {empty}
        </p>
      ) : (
        <ul aria-label={title} className="flex flex-col gap-2 md:gap-0">
          {items.map((item) => (
            <li
              key={item.key}
              className={cn(
                'relative flex min-h-[56px] items-center gap-3 rounded-[14px] border bg-card px-3.5 py-3 md:rounded-none md:border-0 md:border-b md:px-5 md:last:border-b-0',
                actionAlways && 'max-md:flex-wrap transition-colors hover:bg-muted/50',
              )}
            >
              <span
                aria-hidden
                className={cn('size-2 shrink-0 rounded-full max-md:hidden', DOT[item.due.tone])}
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1 md:gap-0.5">
                <span className="flex items-start justify-between gap-3">
                  <span className="min-w-0 font-semibold text-[14px] leading-snug md:text-[13px]">
                    {item.title}
                  </span>
                  <DueText item={item} className="md:hidden" />
                </span>
                {/* Phones wrap the line rather than cut its date off. */}
                <span className="flex items-start justify-between gap-3 md:items-center">
                  <span className="min-w-0 text-pretty text-[12px] text-muted-foreground tabular-nums md:truncate">
                    {item.meta}
                  </span>
                  {item.due.badge && (
                    <StatusBadge tone={item.due.tone} className="md:hidden">
                      {item.due.badge}
                    </StatusBadge>
                  )}
                </span>
              </div>
              <DueText item={item} className="max-md:hidden" />
              {renderLink(item, {
                className: actionAlways ? alwaysClass : linkClass,
                // Starts with the visible words; says everything the row shows, urgency included.
                'aria-label': [item.action, ': ', item.title, ', ', item.meta, ', ', item.due.text]
                  .concat(item.due.badge ? [', ', item.due.badge] : [])
                  .join(''),
                children: item.action,
              })}
            </li>
          ))}
        </ul>
      )}
    </QueueFrame>
  )
}

function DueText({ item, className }: { item: HomeQueueItem; className?: string }) {
  return (
    <span
      className={cn(
        'shrink-0 whitespace-nowrap font-semibold text-[13px] tabular-nums md:text-[12px]',
        DUE_TEXT[item.due.tone],
        className,
      )}
    >
      {item.due.text}
    </span>
  )
}

/** A card with a header on desktop; on phones a heading over separate cards (HomeLandMobile). */
function QueueFrame({
  title = 'Your queue',
  aside = 'Sorted by due date, then impact',
  children,
}: FrameProps & { children: ReactNode }) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-2 md:gap-0 md:overflow-hidden md:rounded-xl md:border md:bg-card"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 md:min-h-[52px] md:items-center md:border-b md:px-5 md:py-3">
        <h2 id={id} className="font-heading font-semibold text-[15px]">
          {title}
        </h2>
        <span className="text-muted-foreground text-xs max-md:hidden">{aside}</span>
      </div>
      {children}
    </section>
  )
}

/** Loading, in the queue's final shape. */
export function HomeQueueSkeleton({ rows = 3, ...frame }: { rows?: number } & FrameProps) {
  return (
    <QueueFrame {...frame}>
      <div aria-hidden className="flex flex-col gap-2 md:gap-0">
        {Array.from({ length: rows }, (_, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity.
            key={i}
            className="flex min-h-[56px] items-center gap-3 rounded-[14px] border bg-card px-3.5 py-3 md:rounded-none md:border-0 md:border-b md:px-5 md:last:border-b-0"
          >
            <Skeleton className="size-2 shrink-0 rounded-full max-md:hidden" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-52 max-w-full" />
              <Skeleton className="h-3 w-32" />
            </div>
            <Skeleton className="h-3 w-14 max-md:hidden" />
            <Skeleton className="h-8 w-28 max-md:hidden" />
          </div>
        ))}
      </div>
    </QueueFrame>
  )
}
