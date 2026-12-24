import { Link } from '@tanstack/react-router'
import { dueDateText, type SubscriptionDetail } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { lagosDay } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { CalendarPlusIcon, KeyRoundIcon, LoaderCircleIcon, Share2Icon } from 'lucide-react'
import { statusBadge } from '../subscription-words'
import { preloadAllocate } from './allocate-dialog-lazy'
import { allocatedChip } from './allocation-words'
import { EndMenu, type EndMenuActions } from './end-menu'
import { endedChip } from './ending-words'

const link =
  'rounded-sm text-link underline underline-offset-4 outline-hidden hover:decoration-2 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

type Props = {
  s: SubscriptionDetail
  onExtend: (() => void) | null
  /** **Share letter of offer**: the phone's share sheet, else the download. */
  onShare: (() => void) | null
  sharing: boolean
  /**
   * **Issue allocation letter** for Sales edit while the sale can be allocated: on when ready,
   * off when not (its reason is on the Documents card, and read out with the button). Null hides it.
   */
  onAllocate: (() => void) | null
  /** Slice 7: the ⋯ menu's Cancel subscription and Mark as defaulted; null hides ⋯. */
  end: EndMenuActions | null
}

/** An instant's day in Lagos ("2026-12-14T23:30:00Z" is 15 Dec there). */
const dayOf = (iso: string) => dueDateText(lagosDay.format(new Date(iso)))

/** "9 Dec – 15 Dec 2026"; across years "9 Dec 2025 – 15 Jan 2026". */
function spanText(from: string, to: string): string {
  const end = dueDateText(to)
  const start = dueDateText(from)
  return from.slice(0, 4) === to.slice(0, 4)
    ? `${start.replace(/ \d{4}$/, '')} – ${end}`
    : `${start} – ${end}`
}

/**
 * "Offer until 14 Dec 2026 · extended", "Active since 9 Dec 2026", "Lapsed on 15 Dec 2026"; an
 * imported sale: "Sold 2 Apr 2025 · imported" (it became active on the import day, not then). An
 * ended sale gives its span ("Active 9 Dec – 15 Dec 2026", "Offered 3 Dec – 5 Dec 2026"): the chip
 * and banner say how it ended.
 */
export function stateLine(
  s: Pick<
    SubscriptionDetail,
    'status' | 'offer' | 'importedOn' | 'activatedAt' | 'lapsedAt' | 'subscribedOn' | 'ending'
  >,
): string {
  if (s.ending) {
    const endedOn = s.ending.endedOn
    if (s.activatedAt) {
      const from = s.importedOn ? s.subscribedOn : lagosDay.format(new Date(s.activatedAt))
      return `Active ${spanText(from, endedOn)}`
    }
    return `Offered ${spanText(s.subscribedOn, endedOn)}`
  }
  if (s.status === 'offered') {
    const extended = s.offer.extension ? ' · extended' : ''
    return `Offer until ${dueDateText(s.offer.validUntil)}${extended}`
  }
  if (s.importedOn && s.status !== 'lapsed') return `Sold ${dueDateText(s.subscribedOn)} · imported`
  if (s.activatedAt) return `Active since ${dayOf(s.activatedAt)}`
  if (s.lapsedAt) return `Lapsed on ${dayOf(s.lapsedAt)}`
  return `Subscribed on ${dueDateText(s.subscribedOn)}`
}

/**
 * The subscription's header (board SubscriptionDetail): SUB number and status, the buyer and
 * unit as links, the project and company, and the offer's date; **Extend offer** (offered only),
 * **Issue allocation letter** (slice 6; primary when ready) and **Share letter of offer**. Once
 * allocated, a chip "Allocated 15 Dec 2026". Slice 7: ⋯ (**Cancel subscription**, **Mark as
 * defaulted**) while it can end; once ended the status reads "Defaulted 15 Dec 2026".
 */
export function SubscriptionHeader({ s, onExtend, onShare, sharing, onAllocate, end }: Props) {
  const status = statusBadge(s.status)
  const badge = s.ending ? { ...status, label: endedChip(s.ending) } : status
  const chip = allocatedChip(s.allocation)
  const a = s.allocation
  const allocating = onAllocate !== null && (a.state === 'ready' || a.state === 'not_ready')
  const ready = allocating && s.can.allocate
  const reason = allocating && !ready ? a.reasonText : null
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-x-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h1
            tabIndex={-1}
            className="font-heading font-semibold text-[22px] leading-tight tracking-[-0.02em] outline-hidden tabular-nums sm:text-2xl"
          >
            {s.number}
          </h1>
          <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
          {chip && <StatusBadge tone="blue">{chip}</StatusBadge>}
          {s.overdue && <StatusBadge tone="rose">Overdue</StatusBadge>}
          {/* Brought in by a sales register import (slice 5): the day it came in. */}
          {s.importedOn && (
            <StatusBadge tone="slate">Imported {dueDateText(s.importedOn)}</StatusBadge>
          )}
        </div>
        <p className="text-pretty text-[13px] text-muted-foreground">
          <Link
            to="/contacts/{-$contactId}"
            params={{ contactId: s.buyer.id }}
            search={{ from: 'buyers' }}
            preload="intent"
            className={`${link} font-semibold`}
          >
            {s.buyer.name}
          </Link>
          {' · '}
          <Link
            to="/sales/units/$unitId"
            params={{ unitId: s.unit.id }}
            preload="intent"
            className={link}
          >
            Unit {s.unit.number}
          </Link>
          {` · ${s.unitTypeName} · ${s.project.name} · ${s.entityName}`}
        </p>
        <p className="text-[13px] tabular-nums">
          {stateLine(s)}
          <span className="text-muted-foreground"> · sold by {s.salesAgentName}</span>
        </p>
      </div>
      {(onExtend || onShare || allocating || end) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
          {onExtend && (
            <Button variant="outline" onClick={onExtend} className="max-md:h-11 max-md:flex-1">
              <CalendarPlusIcon aria-hidden />
              Extend offer
            </Button>
          )}
          {onShare && (
            <Button
              variant={ready ? 'outline' : 'default'}
              onClick={onShare}
              disabled={sharing}
              aria-busy={sharing || undefined}
              // On phones the primary action comes first.
              className={cn('max-md:h-11 max-md:flex-1', !ready && 'max-md:order-first')}
            >
              {sharing ? (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              ) : (
                <Share2Icon aria-hidden />
              )}
              Share letter of offer
            </Button>
          )}
          {allocating && (
            <Button
              variant={ready ? 'default' : 'outline'}
              onClick={onAllocate ?? undefined}
              disabled={!ready}
              onPointerEnter={ready ? preloadAllocate : undefined}
              onFocus={ready ? preloadAllocate : undefined}
              aria-describedby={reason ? 'allocation-reason' : undefined}
              className={cn('max-md:h-11 max-md:flex-1', ready && 'max-md:order-first')}
            >
              <KeyRoundIcon aria-hidden />
              Issue allocation letter
            </Button>
          )}
          {end && <EndMenu number={s.number} actions={end} />}
          {/* The reason shows once, on the Documents card; the off button still says it. */}
          {reason && (
            <span id="allocation-reason" className="sr-only">
              {reason}
            </span>
          )}
        </div>
      )}
    </header>
  )
}
