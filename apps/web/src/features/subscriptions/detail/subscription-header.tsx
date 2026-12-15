import { Link } from '@tanstack/react-router'
import { dueDateText, type SubscriptionDetail } from '@vento/shared'
import { CalendarPlusIcon, LoaderCircleIcon, Share2Icon } from 'lucide-react'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { lagosDay } from '@/lib/format'
import { statusBadge } from '../subscription-words'

const link =
  'rounded-sm text-link underline underline-offset-4 outline-hidden hover:decoration-2 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

type Props = {
  s: SubscriptionDetail
  onExtend: (() => void) | null
  /** **Share letter of offer**: the phone's share sheet, else the download. */
  onShare: (() => void) | null
  sharing: boolean
}

/** An instant's day in Lagos ("2026-12-14T23:30:00Z" is 15 Dec there). */
const dayOf = (iso: string) => dueDateText(lagosDay.format(new Date(iso)))

/**
 * "Offer until 14 Dec 2026 · extended", "Active since 9 Dec 2026", "Lapsed on 15 Dec 2026"; an
 * imported sale: "Sold 2 Apr 2025 · imported" (it became active on the import day, not then).
 */
export function stateLine(
  s: Pick<
    SubscriptionDetail,
    'status' | 'offer' | 'importedOn' | 'activatedAt' | 'lapsedAt' | 'subscribedOn'
  >,
): string {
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
 * unit as links, the project and company, and the offer's date; **Extend offer** (offered only)
 * and **Share letter of offer**.
 */
export function SubscriptionHeader({ s, onExtend, onShare, sharing }: Props) {
  const badge = statusBadge(s.status)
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
      {(onExtend || onShare) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {onExtend && (
            <Button variant="outline" onClick={onExtend} className="max-md:h-11 max-md:flex-1">
              <CalendarPlusIcon aria-hidden />
              Extend offer
            </Button>
          )}
          {onShare && (
            <Button
              onClick={onShare}
              disabled={sharing}
              aria-busy={sharing || undefined}
              className="max-md:h-11 max-md:flex-1"
            >
              {sharing ? (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              ) : (
                <Share2Icon aria-hidden />
              )}
              Share letter of offer
            </Button>
          )}
        </div>
      )}
    </header>
  )
}
