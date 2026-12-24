import { Link } from '@tanstack/react-router'
import { type BuyerRow, segmentLabel } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { ChevronRightIcon } from 'lucide-react'
import { phoneText } from '@/features/contacts/contact-words'
import { kycBadge, OUTLINE_BADGE } from '../kyc/kyc-words'

/** Phones: one card per buyer (name and KYC, then phone and segment). A tap opens them. */
export function BuyersCards({ rows }: { rows: readonly BuyerRow[] }) {
  return (
    <ul aria-label="Buyers" className="flex flex-col gap-2">
      {rows.map((b) => {
        const badge = b.kyc && kycBadge(b.kyc.status, b.kyc.idExpired)
        const facts = [phoneText(b.phone), segmentLabel(b.segment), b.archivedAt && 'Archived']
          .filter(Boolean)
          .join(' · ')
        return (
          <li key={b.id}>
            <Link
              to="/contacts/{-$contactId}"
              params={{ contactId: b.id }}
              search={{ from: 'buyers' }}
              preload="intent"
              className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-semibold text-sm">{b.name}</span>
                  {badge && (
                    <StatusBadge tone={badge.tone} className={cn(badge.outline && OUTLINE_BADGE)}>
                      {badge.label}
                    </StatusBadge>
                  )}
                </span>
                <span className="text-muted-foreground text-xs tabular-nums">{facts}</span>
              </span>
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
