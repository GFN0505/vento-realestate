import { useEffect, useRef, useState } from 'react'
import type { UnmatchedSearch } from './unmatched-search'
import type { useUnmatchedAddress } from './use-unmatched-address'

/**
 * When the top bar's company changes, the open payment and the page belong to the old one: they
 * drop at once (this render) and leave the address after.
 */
export function useCompanyScope(
  search: UnmatchedSearch,
  entity: string | undefined,
  address: ReturnType<typeof useUnmatchedAddress>,
): UnmatchedSearch {
  const [scope, setScope] = useState(entity)
  const moved = scope !== entity
  const left = useRef<string | undefined>(undefined)
  const stale = Boolean(search.item || search.line || search.page || search.sale)
  useEffect(() => {
    if (!moved) return
    // The new company is taken on once the old page and payment have left the address, so
    // its list never reads the old page.
    if (!stale) {
      left.current = undefined
      return setScope(entity)
    }
    if (left.current === entity) return
    left.current = entity
    address.leaveScope()
  }, [moved, stale, entity, address])
  return moved ? { source: search.source, reason: search.reason, status: search.status } : search
}
