import type { Bill } from '@vento/shared'
import { useEffect, useRef } from 'react'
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
