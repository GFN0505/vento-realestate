import type { ReceiptDetail } from '@vento/shared'
import { CopyButton } from '@/features/integrations/paystack/copy-button'
import { channelText } from '../paystack-channel'
import { Fact } from './receipt-fact'

/** Paystack's receipt (Finance slice 12): its whole reference, with **Copy**, and how it was paid. */
export function PaystackFacts({ paystack }: { paystack: NonNullable<ReceiptDetail['paystack']> }) {
  return (
    <>
      <Fact label="Channel">{channelText(paystack.channel)}</Fact>
      <Fact label="Paystack ref">
        <span className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 break-all font-mono text-xs">{paystack.reference}</code>
          <CopyButton
            text={paystack.reference}
            done="Reference copied"
            label="Copy Paystack reference"
            className="max-md:h-11"
          />
        </span>
      </Fact>
    </>
  )
}
