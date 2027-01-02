import { useQuery } from '@tanstack/react-query'
import { PAYSTACK_PAUSED_WORDS, type SubscriptionDetail } from '@vento/shared'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { CirclePauseIcon, EllipsisIcon, SearchCheckIcon } from 'lucide-react'
import { CopyButton } from '@/features/integrations/paystack/copy-button'
import { INTEGRATIONS_COPY } from '@/features/integrations/paystack/integrations-words'
import { saleAccountQuery } from '@/features/integrations/paystack/paystack-queries'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { preloadRequery } from './requery-lazy'

const menuTrigger =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-md border bg-card text-muted-foreground outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted md:size-8'

/**
 * *Pay by transfer* (Finance slice 11 plan §7): the buyer's own Paystack account for a naira
 * sale, "Wema Bank · 9930000737 · VICTORIA GARDENS/ADAEZE OKONKWO", with **Copy**. Nothing shows
 * while it loads, fails or doesn't exist: no placeholder (the server shows it only while it can
 * receive money, decision 0088). Slice 12: ⋯ **Check for a missed transfer** for Finance create.
 * B6 (decision 4): while Vento Real Estate has Paystack paused the line stays, with Copy and its
 * menu (money into it is still receipted), and an amber line says it isn't printed.
 */
export function SaleAccountLine({
  s,
  onRequery,
}: {
  s: SubscriptionDetail
  /** Opens Check for a missed transfer; null when the page can't. */
  onRequery?: (() => void) | null
}) {
  const access = useEffectiveAccess()
  const asked =
    access.features.has('finance.paystack') &&
    can(access.permissions, 'sales', 'view') &&
    s.currency === 'NGN'
  const account = useQuery({ ...saleAccountQuery(s.id), enabled: asked }).data
  if (!asked || !account) return null
  const requery = onRequery && can(access.permissions, 'finance', 'create') ? onRequery : null
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border px-3 py-2.5 text-[13px]">
      <span className="min-w-0">
        <span className="block font-medium">Pay by transfer</span>
        <span className="block break-words text-muted-foreground tabular-nums">
          {account.bankName} · {account.accountNumber} · {account.accountName}
        </span>
        {account.pausedByVento && (
          <span className="mt-1 flex items-start gap-1.5 text-status-amber-fg text-xs">
            <CirclePauseIcon aria-hidden className="mt-px size-3.5 shrink-0" />
            {PAYSTACK_PAUSED_WORDS.saleLine}
          </span>
        )}
      </span>
      <span className="flex items-center gap-2">
        <CopyButton
          text={account.accountNumber}
          done={INTEGRATIONS_COPY.accountCopied}
          label={`Copy ${s.buyer.name}'s account number`}
          className="max-md:h-11"
        />
        {requery && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="More for Pay by transfer"
              data-requery-trigger
              onPointerEnter={preloadRequery}
              onFocus={preloadRequery}
              className={menuTrigger}
            >
              <EllipsisIcon aria-hidden className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-52">
              <DropdownMenuItem onSelect={requery}>
                <SearchCheckIcon aria-hidden />
                Check for a missed transfer
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </span>
    </div>
  )
}
