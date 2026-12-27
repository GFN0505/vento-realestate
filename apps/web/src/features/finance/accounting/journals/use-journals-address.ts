import { isJournalReference } from '@vento/shared'
import { useState } from 'react'
import { useOverlayHistory } from '@/lib/overlay-history'
import { journalsRoute } from './journals-route'
import type { JournalsSearch } from './journals-search'

type Search = JournalsSearch & { entity?: string }

/**
 * The list the reader last saw, so an entry's back link returns to it with its filters and page
 * (memory, not the address: an entry's own link stays short to share).
 */
let lastList: Search = {}
export const rememberList = (search: Search) => {
  // The list, not the sheet that was open over it.
  const { journal: _, ...list } = search
  lastList = list
}
export const lastJournalsList = (entity: string | undefined): Search =>
  lastList.entity === entity ? lastList : { entity }

/** The Manual journal sheet's moves through the address (slice 5): Back closes it. */
export function useJournalSheetAddress() {
  const navigate = journalsRoute.useNavigate()
  const overlay = useOverlayHistory()
  const nav = (patch: (prev: Search) => Search, replace = false) =>
    navigate({ search: patch, replace })
  return {
    /** The sheet over the list: `new`, or a draft. */
    open: (journal: string) => overlay.opened(nav((prev) => ({ ...prev, journal }))),
    /** A new journal's first save: the address names the draft (and its company) from now on. */
    adopt: (journal: string, entity: string) =>
      overlay.replaced(nav((prev) => ({ ...prev, entity, journal }), true)),
    close: () => overlay.close(() => void nav((prev) => ({ ...prev, journal: undefined }), true)),
  }
}

/** The Reverse journal sheet over an entry (slice 5): Back closes it. */
export function useReverseSheetAddress() {
  const navigate = journalsRoute.useNavigate()
  const overlay = useOverlayHistory()
  return {
    open: () =>
      overlay.opened(navigate({ search: (prev: Search) => ({ ...prev, sheet: 'reverse' }) })),
    close: () =>
      overlay.close(
        () =>
          void navigate({
            search: (prev: Search) => ({ ...prev, sheet: undefined }),
            replace: true,
          }),
      ),
  }
}

/** Journals' moves through its address: filters, order and pages. */
export function useJournalsAddress() {
  const navigate = journalsRoute.useNavigate()
  const go = (patch: (prev: Search) => Search, replace = false) =>
    void navigate({ search: patch, replace })
  return {
    /** Filters start again at page 1, replacing as filters do. */
    filter: (patch: Partial<JournalsSearch>) =>
      go((prev) => ({ ...prev, ...patch, page: undefined }), true),
    clear: () =>
      go((prev) => ({ entity: prev.entity, sort: prev.sort, journal: prev.journal }), true),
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
