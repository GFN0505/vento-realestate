import {
  type Bill,
  billNotPayableMessage,
  billPayVoidPendingMessage,
  billVoidPendingMessage,
} from '@vento/shared'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import type { useBillSend } from './use-bill-send'

/**
 * `?sheet=send` (New bill's **Send for approval** lands here once the draft is saved): the sheet
 * starts once for a draft that can be sent; anything else drops it from the address quietly.
 */
export function useSendFromAddress(
  asked: boolean,
  bill: Bill,
  sender: ReturnType<typeof useBillSend>,
  close: () => void,
) {
  const latest = useRef({ bill, sender, close })
  latest.current = { bill, sender, close }
  const started = useRef(false)
  useEffect(() => {
    if (!asked) {
      started.current = false
      return
    }
    if (started.current) return
    started.current = true
    const { bill: b, sender: s, close: c } = latest.current
    if (b.status === 'draft' && b.can.send) s.start(b)
    else c()
  }, [asked])
}

/** Back to the header's primary when a sheet closes; once it's gone (sent), the title. */
export function backToHeader(event: Event) {
  const back =
    document.querySelector<HTMLElement>('[data-bill-send]') ??
    document.querySelector<HTMLElement>('main h1')
  if (!back) return
  event.preventDefault()
  back.focus()
}

/**
 * `?sheet=void` on a bill that can't be voided now (already void, paid, or its void waiting for
 * approval): drops it from the address once, on arrival, saying why when a void already waits.
 * Only on arrival: after sending, the bill's void waits while the address still says void.
 */
export function useVoidFromAddress(asked: boolean, bill: Bill, close: () => void) {
  const latest = useRef({ bill, close })
  latest.current = { bill, close }
  const checked = useRef(false)
  useEffect(() => {
    if (!asked) {
      checked.current = false
      return
    }
    if (checked.current) return
    checked.current = true
    const { bill: b, close: c } = latest.current
    if (b.can.void) return
    c()
    if (b.voidWaiting) toast.info(billVoidPendingMessage(b.number))
  }, [asked])
}

/**
 * `?sheet=pay` (Home's **Pay**, ⌘K) on a bill that can't be paid now (paid, void, not approved,
 * or its void waiting): drops it from the address once, on arrival, saying why when it can.
 */
export function usePayFromAddress(asked: boolean, bill: Bill, close: () => void) {
  useOnArrival(asked, () => {
    if (bill.can.pay) return
    close()
    if (bill.voidWaiting) toast.info(billPayVoidPendingMessage(bill.number))
    else if (bill.status === 'paid') toast.info(billNotPayableMessage(bill.number, 'paid'))
  })
}

/**
 * `?sheet=reverse&payment=` for a payment that isn't this bill's, or one already reversed or
 * waiting, or for someone who can't reverse: drops it from the address once, on arrival.
 */
export function useReverseFromAddress(
  asked: boolean,
  bill: Bill,
  paymentId: string | undefined,
  close: () => void,
) {
  useOnArrival(asked, () => {
    const payment = bill.payments.find((p) => p.id === paymentId)
    if (bill.can.reversePayment && payment && !payment.reversal) return
    close()
  })
}

/** Runs `check` once each time `asked` turns on, with the latest values. */
function useOnArrival(asked: boolean, check: () => void) {
  const latest = useRef(check)
  latest.current = check
  const checked = useRef(false)
  useEffect(() => {
    if (!asked) {
      checked.current = false
      return
    }
    if (checked.current) return
    checked.current = true
    latest.current()
  }, [asked])
}

/**
 * Whether a sheet in the address stays open: decided when it opens, so the bill changing under
 * it (paid in full by this very sheet, a reversal now waiting) doesn't pull it shut before its
 * own close runs.
 */
export function useOpenOnArrival(asked: boolean, allowed: boolean): boolean {
  const atOpen = useRef<boolean | null>(null)
  if (!asked) atOpen.current = null
  else if (atOpen.current === null) atOpen.current = allowed
  return asked && atOpen.current === true
}
