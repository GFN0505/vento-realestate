import type { VendorDetail } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Clock3Icon, TriangleAlertIcon, UploadIcon } from 'lucide-react'
import { expiryBanner } from './vendor-words'

const TONE = {
  rose: { box: 'border-status-rose-border bg-status-rose-bg', text: 'text-status-rose-fg' },
  amber: { box: 'border-status-amber-border bg-status-amber-bg', text: 'text-status-amber-fg' },
} as const

/**
 * Under the header (board ContractorProfile): the registration closest to expiry, when it
 * expires within 30 days (amber) or has expired (rose), and what that means for purchase orders.
 * **Add renewed certificate** for those who can change vendors; no **Request renewal** (email to
 * vendors isn't in this slice).
 */
export function ExpiryBanner({
  vendor,
  onRenew,
  onIntent,
}: {
  vendor: VendorDetail
  onRenew: ((registrationId: string) => void) | null
  onIntent: () => void
}) {
  const r = vendor.registration
  const words = r && !vendor.archivedAt ? expiryBanner(r, vendor.name) : null
  if (!r || !words) return null
  const tone = TONE[words.tone]
  const Icon = words.tone === 'rose' ? TriangleAlertIcon : Clock3Icon
  return (
    <section
      aria-label="Registration expiry"
      className={cn(
        'flex flex-col gap-3 rounded-[12px] border px-4 py-3.5 md:flex-row md:items-center md:gap-4',
        tone.box,
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', tone.text)} />
        <p className="text-pretty text-[13px] leading-relaxed">
          <span className={cn('font-semibold', tone.text)}>{words.title}</span> {words.body}
        </p>
      </div>
      {onRenew && (
        <Button
          size="sm"
          onClick={() => onRenew(r.id)}
          onPointerEnter={onIntent}
          onFocus={onIntent}
          className="shrink-0 max-md:h-11"
        >
          <UploadIcon aria-hidden />
          Add renewed certificate
        </Button>
      )}
    </section>
  )
}
