import { type Encumbrance, mostSerious, type ParcelDetail } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Clock3Icon, LandmarkIcon, TriangleAlertIcon } from 'lucide-react'
import { WaitingForApproval } from '@/features/approvals/send/waiting-for-approval'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import {
  andMoreText,
  BLOCKS_SALES_LINE,
  CLEARING_WAITS_LINE,
  clearingWaitDetail,
  ENCUMBRANCE_COPY,
  encumbranceTitle,
  mortgageBannerLine,
  nextDateText,
} from '../encumbrance-words'

type Props = {
  parcel: ParcelDetail
  /** Clear on the banner's one; null when the viewer can't ask. */
  onClear: ((enc: Encumbrance) => void) | null
  /** "and 2 more": the Encumbrances tab. */
  onShowAll: () => void
  onIntent: () => void
  /** The Encumbrances tab is open: its card shows a waiting request, so the banner doesn't. */
  tabOpen: boolean
}

const TONE = {
  rose: { box: 'border-status-rose-border bg-status-rose-bg', text: 'text-status-rose-fg' },
  amber: { box: 'border-status-amber-border bg-status-amber-bg', text: 'text-status-amber-fg' },
} as const

/**
 * Between the header and the tracker (board ParcelDetail; design-system: an active encumbrance
 * shows a rose warning wherever the parcel appears). Rose names the most serious blocking one;
 * amber says a mortgage doesn't block. While clearing waits for approval the banner takes the
 * waiting tone (amber, a clock) and says so once: here, or on the card when the Encumbrances tab
 * is open. From `parcels.get`, so it never shifts the page in.
 */
export function EncumbranceBanner({ parcel, onClear, onShowAll, onIntent, tabOpen }: Props) {
  const access = useEffectiveAccess()
  const active = parcel.encumbrances.filter((e) => e.status === 'active')
  const top = mostSerious(active)
  if (!top) return null
  const others = active.length - 1
  const blocking = top.blocksSales
  const pending = top.pendingClear
  const canApprove = can(access.permissions, 'land', 'approve')
  const tone = TONE[blocking && !pending ? 'rose' : 'amber']
  const Icon = pending ? Clock3Icon : blocking ? TriangleAlertIcon : LandmarkIcon

  return (
    <section
      aria-label="Encumbrance"
      className={cn('flex flex-col gap-3 rounded-[12px] border px-4 py-3.5', tone.box)}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Icon aria-hidden className={cn('mt-0.5 size-4.5 shrink-0', tone.text)} />
          <div className="flex min-w-0 flex-col gap-0.5 text-[13px] leading-snug">
            <p className="font-semibold text-pretty [overflow-wrap:anywhere]">
              <span className={tone.text}>
                {blocking
                  ? encumbranceTitle(top.type, top.reference)
                  : mortgageBannerLine(top.claimant)}
              </span>
              {others > 0 && (
                <>
                  {' · '}
                  <button
                    type="button"
                    onClick={onShowAll}
                    className="rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2"
                  >
                    {andMoreText(others)}
                  </button>
                </>
              )}
            </p>
            {blocking && (
              <p className="text-pretty text-foreground/80">
                {pending && tabOpen ? CLEARING_WAITS_LINE : BLOCKS_SALES_LINE}
                {top.nextOn && ` ${nextDateText(top.type, top.nextOn)}.`}
              </p>
            )}
          </div>
        </div>
        {blocking && onClear && !pending && (
          <Button
            variant="outline"
            onClick={() => onClear(top)}
            onPointerEnter={onIntent}
            onFocus={onIntent}
            className="bg-card max-md:h-11 max-md:w-full"
          >
            {ENCUMBRANCE_COPY.clear}
          </Button>
        )}
      </div>
      {pending && !tabOpen && (
        <WaitingForApproval
          pending={pending}
          what="Clearing"
          detail={clearingWaitDetail(top.blocksSales)}
          canOpen={pending.isOwn || canApprove}
          landmark={false}
          inline
          className="border-status-amber-border border-t pt-3 pl-7.5"
        />
      )}
    </section>
  )
}
