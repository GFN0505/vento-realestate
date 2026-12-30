import { useQuery } from '@tanstack/react-query'
import type { SubscriptionDetail } from '@vento/shared'
import { CopyButton } from '@/features/integrations/paystack/copy-button'
import { INTEGRATIONS_COPY } from '@/features/integrations/paystack/integrations-words'
import { saleAccountQuery } from '@/features/integrations/paystack/paystack-queries'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'

/**
 * *Pay by transfer* (Finance slice 11 plan §7): the buyer's own Paystack account for a naira
 * sale, "Wema Bank · 9930000737 · VICTORIA GARDENS/ADAEZE OKONKWO", with **Copy**. Nothing shows
 * while it loads, fails or doesn't exist: no placeholder (the server shows it only while it can
 * receive money, decision 0088).
 */
export function SaleAccountLine({ s }: { s: SubscriptionDetail }) {
  const access = useEffectiveAccess()
  const asked =
    access.features.has('finance.paystack') &&
    can(access.permissions, 'sales', 'view') &&
    s.currency === 'NGN'
  const account = useQuery({ ...saleAccountQuery(s.id), enabled: asked }).data
  if (!asked || !account) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border px-3 py-2.5 text-[13px]">
      <span className="min-w-0">
        <span className="block font-medium">Pay by transfer</span>
        <span className="block text-muted-foreground tabular-nums">
          {account.bankName} · {account.accountNumber} · {account.accountName}
        </span>
      </span>
      <CopyButton
        text={account.accountNumber}
        done={INTEGRATIONS_COPY.accountCopied}
        label={`Copy ${s.buyer.name}'s account number`}
        className="max-md:h-11"
      />
    </div>
  )
}
