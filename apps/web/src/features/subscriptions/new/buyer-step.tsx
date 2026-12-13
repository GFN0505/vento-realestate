import { Decimal, moneyText, type SubscriptionDraft } from '@vento/shared'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { PickList } from '@/features/sales/reserve/pick-list'
import { useBuyerPicker } from '@/features/sales/reserve/use-buyer-picker'
import { kycLine } from './flow-words'

type Props = {
  buyerId: string | undefined
  d: SubscriptionDraft | undefined
  loading: boolean
  contractNgn: string | null
  onPick: (buyerId: string | undefined) => void
  blocked: string | null
  error?: string
}

/**
 * Buyer: search by name, phone or email; once picked, their KYC ("KYC verified 12 Nov 2026") and,
 * when the rule asks at this price, "Source of funds is needed at this price." KYC can follow:
 * the offer goes active once it's verified.
 */
export function BuyerStep({ buyerId, d, loading, contractNgn, onPick, blocked, error }: Props) {
  const picker = useBuyerPicker()
  const buyer = d?.buyer
  if (buyerId && (loading || !buyer))
    return <Skeleton aria-hidden className="h-20 rounded-[10px]" />
  if (buyerId && buyer) {
    const kyc = kycLine(buyer)
    const price = contractNgn ?? d?.listPrice ?? null
    const sof =
      d?.sourceOfFundsAt !== null &&
      price !== null &&
      d &&
      new Decimal(price).gte(d.sourceOfFundsAt ?? 0)
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1 rounded-[10px] border bg-card px-4 py-3.5">
          <span className="font-semibold">{buyer.name}</span>
          {kyc && <span className="text-[13px] text-muted-foreground">{kyc}</span>}
          {sof && d?.sourceOfFundsAt && (
            <span className="text-[13px] text-status-amber-fg">
              Source of funds is needed at this price (from {moneyText(d.sourceOfFundsAt, 'NGN')}).
            </span>
          )}
        </div>
        {blocked && (
          <p role="alert" className="text-[13px] text-destructive">
            {blocked}
          </p>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onPick(undefined)}
          className="self-start max-md:h-11"
        >
          Change buyer
        </Button>
      </div>
    )
  }
  return (
    <PickList
      label="Buyer"
      placeholder="Name, phone or email"
      text={picker.text}
      onText={picker.setText}
      options={picker.options}
      picked={buyerId}
      onPick={onPick}
      searching={picker.searching}
      none={
        picker.q.length < 2
          ? 'Type at least 2 letters of their name, phone or email.'
          : 'No buyers match. Add them in Sales → Buyers first.'
      }
      error={error}
    />
  )
}
