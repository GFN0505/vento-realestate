import type { SubscriptionDetail } from '@vento/shared'
import { useEffect, useRef, useState } from 'react'
import { useSubscriptionsAddress } from '../use-subscriptions-address'

/**
 * Whether Issue allocation letter's confirm is open (`?allocate=1`). Home's link may be out of
 * date: a sale that isn't ready (or someone without Sales edit) drops the parameter. Once open,
 * it stays open until closed, so a refusal stays on screen in its words while the page re-reads
 * the sale as no longer ready.
 */
export function useAllocateAddress(s: SubscriptionDetail, allocate: 1 | undefined): boolean {
  const address = useSubscriptionsAddress()
  const close = useRef(address.closeAllocate)
  close.current = address.closeAllocate
  const [open, setOpen] = useState(false)
  if (allocate === 1 && s.can.allocate && !open) setOpen(true)
  if (allocate !== 1 && open) setOpen(false)
  const stale = allocate === 1 && !s.can.allocate && !open
  useEffect(() => {
    if (stale) close.current()
  }, [stale])
  return open
}
