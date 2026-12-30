import type { Bill } from '@vento/shared'
import type { BillsSearch } from './bills-search'
import { LazyPayBill } from './pay-bill-lazy'
import { LazyReversePayment } from './reverse-payment-lazy'
import {
  useOpenOnArrival,
  usePayFromAddress,
  useReverseFromAddress,
  useVoidFromAddress,
} from './use-send-from-address'
import { LazyVoidBill } from './void-bill-lazy'

type Props = {
  bill: Bill
  sheet?: BillsSearch['sheet']
  payment?: string
  onClose: () => void
}

/**
 * The bill's sheets in the address (`?sheet=void`, `pay`, `reverse&payment=`), each its own
 * chunk. One that can't open for this bill now drops from the address on arrival, saying why.
 */
export function BillSheets({ bill, sheet, payment, onClose }: Props) {
  useVoidFromAddress(sheet === 'void', bill, onClose)
  usePayFromAddress(sheet === 'pay', bill, onClose)
  useReverseFromAddress(sheet === 'reverse', bill, payment, onClose)
  const reversing = bill.payments.find((p) => p.id === payment) ?? null
  const payOpen = useOpenOnArrival(sheet === 'pay', bill.can.pay)
  const reverseOpen = useOpenOnArrival(
    sheet === 'reverse',
    bill.can.reversePayment && reversing !== null && !reversing.reversal,
  )
  return (
    <>
      <LazyVoidBill open={bill.can.void && sheet === 'void'} bill={bill} onClose={onClose} />
      <LazyPayBill open={payOpen} bill={bill} onClose={onClose} />
      <LazyReversePayment
        open={reverseOpen && reversing !== null}
        bill={bill}
        payment={reversing}
        onClose={onClose}
      />
    </>
  )
}
