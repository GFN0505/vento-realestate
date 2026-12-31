import { useQuery } from '@tanstack/react-query'
import type { SubscriptionDetail } from '@vento/shared'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CopyButton } from '@/features/integrations/paystack/copy-button'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { orpc } from '@/lib/orpc'
import { can } from '@/lib/permissions'

/** Only a sale that still has money to take can be paid by card (decision 0090). */
const TAKES_CARD = new Set(['offered', 'active'])

/**
 * *Pay by card* (Finance slice 12 plan §7, decision 0090): the sale's card payment link with
 * **Copy payment link**, to send on WhatsApp or by email. Without a link nothing shows, except to
 * Finance, who see why in muted words ("No email for Adaeze Okonkwo, so card links can't be
 * sent."). The server makes the link the first time it's asked for.
 */
export function PayCardLine({ s }: { s: SubscriptionDetail }) {
  const access = useEffectiveAccess()
  const asked =
    access.features.has('finance.paystack') &&
    can(access.permissions, 'sales', 'view') &&
    s.currency === 'NGN' &&
    TAKES_CARD.has(s.status)
  const query = useQuery({
    ...orpc.paystack.payLink.queryOptions({
      input: { subscriptionId: s.id },
      // Short, so an email just added to the buyer brings the link without a reload.
      staleTime: 30_000,
      retry: 1,
    }),
    enabled: asked,
  })
  if (!asked) return null
  const link = query.data
  if (query.isPending) return <PayCardSkeleton />
  if (!link) return null
  if (link.url === null) {
    if (!can(access.permissions, 'finance', 'view')) return null
    return (
      <p className="rounded-md border border-dashed px-3 py-2.5 text-[13px] text-muted-foreground">
        <span className="font-medium text-foreground">Pay by card</span> · {link.why}
      </p>
    )
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border px-3 py-2.5 text-[13px]">
      <span className="min-w-0 flex-1 basis-48">
        <span className="block font-medium">Pay by card</span>
        <span className="block truncate text-muted-foreground" title={link.url}>
          {link.url.replace(/^https?:\/\//, '')}
        </span>
      </span>
      <CopyButton
        text={link.url}
        done="Payment link copied"
        label="Copy payment link"
        caption="Copy payment link"
        className="max-md:h-11"
      />
    </div>
  )
}

/** The line's own height while the link is read, so the card doesn't jump when it arrives. */
function PayCardSkeleton() {
  return (
    <div aria-hidden className="rounded-md border px-3 py-2.5 text-[13px]">
      <span className="block font-medium text-muted-foreground">Pay by card</span>
      <span className="flex h-lh items-center">
        <Skeleton className="h-3 w-48 max-w-full" />
      </span>
      {/* On a phone the Copy button wraps below the link. */}
      <Skeleton className="mt-2 h-11 w-44 md:hidden" />
    </div>
  )
}
