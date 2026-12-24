import { useQueryClient } from '@tanstack/react-query'
import { Decimal, moneyText, type SubscriptionDraft } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { invalidateBuyers } from '@/features/sales/buyers/buyers-queries'
import { focusFirst } from '@/features/sales/reserve/focus-first'
import { PickList } from '@/features/sales/reserve/pick-list'
import { QuickAddBuyer } from '@/features/sales/reserve/quick-add-buyer'
import { useBuyerPicker } from '@/features/sales/reserve/use-buyer-picker'
import { useQuickAdd } from '@/features/sales/reserve/use-quick-add'
import { SALES_TOAST } from '@/features/sales/sales-toast'
import { client } from '@/lib/orpc'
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
  return <FindOrAdd buyerId={buyerId} onPick={onPick} error={error} />
}

/**
 * No buyer yet: search, or **New buyer** for the quick add (name, phone, country) with the
 * duplicate check; **Add buyer** saves them and the flow goes on with them.
 */
function FindOrAdd({ buyerId, onPick, error }: Pick<Props, 'buyerId' | 'onPick' | 'error'>) {
  const id = useId()
  const picker = useBuyerPicker()
  const quick = useQuickAdd()
  const queryClient = useQueryClient()
  const online = useOnline()
  const [adding, setAdding] = useState(false)
  const [pending, setPending] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  async function add() {
    setRefusal(null)
    const checked = quick.check()
    if (!checked.ok) return focusFirst(id)
    if (!online) return setRefusal(OFFLINE_SAVE_ERROR)
    setPending(true)
    try {
      const buyer = await client.sales.buyers.create(checked.input)
      invalidateBuyers(queryClient)
      toast.success(`${buyer.name} added as a buyer`, SALES_TOAST)
      onPick(buyer.id)
    } catch (caught) {
      if (!quick.refused(caught)) setRefusal(apiErrorMessage(caught))
    } finally {
      setPending(false)
    }
  }

  return (
    <div data-form={id} className="flex flex-col gap-3">
      {adding ? (
        <>
          <QuickAddBuyer id={id} q={quick} onUsed={(contactId) => onPick(contactId)} />
          {refusal && (
            <p role="alert" className="text-[13px] text-destructive">
              {refusal}
            </p>
          )}
          <Button
            type="button"
            onClick={() => void add()}
            disabled={pending || !online}
            aria-busy={pending || undefined}
            className="self-start max-md:h-11 max-md:w-full"
          >
            {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            Add buyer
          </Button>
        </>
      ) : (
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
              : 'No buyers match. Add them as a new buyer.'
          }
          error={error}
        />
      )}
      <Button
        type="button"
        variant="link"
        onClick={() => setAdding((a) => !a)}
        className="h-auto self-start p-0 max-md:min-h-11"
      >
        {adding ? 'Find an existing buyer' : 'New buyer'}
      </Button>
    </div>
  )
}
