import { isJournalReference } from '@vento/shared'
import { useState } from 'react'
import { journalsRoute } from './journals-route'
import type { JournalsSearch } from './journals-search'

type Search = JournalsSearch & { entity?: string }

/**
 * The list the reader last saw, so an entry's back link returns to it with its filters and page
 * (memory, not the address: an entry's own link stays short to share).
 */
let lastList: Search = {}
export const rememberList = (search: Search) => {
  lastList = search
}
export const lastJournalsList = (entity: string | undefined): Search =>
  lastList.entity === entity ? lastList : { entity }

/** Journals' moves through its address: filters, order and pages. */
export function useJournalsAddress() {
  const navigate = journalsRoute.useNavigate()
  const go = (patch: (prev: Search) => Search, replace = false) =>
    void navigate({ search: patch, replace })
  return {
    /** Filters start again at page 1, replacing as filters do. */
    filter: (patch: Partial<JournalsSearch>) =>
      go((prev) => ({ ...prev, ...patch, page: undefined }), true),
    clear: () => go((prev) => ({ entity: prev.entity, sort: prev.sort }), true),
    page: (page: number) => go((prev) => ({ ...prev, page: page > 1 ? page : undefined })),
    /** A page past the end, corrected: the address it replaces was never a real page. */
    correctPage: (page: number) =>
      go((prev) => ({ ...prev, page: page > 1 ? page : undefined }), true),
  }
}

/**
 * Words typed in the search that aren't a JE, RCT, GRN or SUB number stay in the box and out of
 * the address (a buyer's name has no place in a shared link or a server log); the page says how
 * to search instead. A reference goes to the address as usual.
 */
export function useFreeWords(
  search: JournalsSearch,
  address: ReturnType<typeof useJournalsAddress>,
) {
  const [free, setFree] = useState<string>()
  const onSearch = (q: string | undefined) => {
    if (q && !isJournalReference(q)) {
      setFree(q)
      if (search.q) address.filter({ q: undefined })
      return
    }
    setFree(undefined)
    address.filter({ q })
  }
  const clear = () => {
    setFree(undefined)
    address.clear()
  }
  return { free, clear, query: { value: free ?? search.q, onSearch } }
}
