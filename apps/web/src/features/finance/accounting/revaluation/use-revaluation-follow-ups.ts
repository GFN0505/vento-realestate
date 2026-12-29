import type { FxCurrency, RevaluationPreview, RunSummary } from '@vento/shared'
import { useEffect, useState } from 'react'
import { deadPick } from './preview-refusal'
import { LOCKING_LINK_ID, POST_ID } from './revaluation-footer'
import type { RevaluationSearch } from './revaluation-search'
import type { RevaluationAddress } from './use-revaluation-address'

export const addButtonId = (currency: FxCurrency) => `reval-add-${currency}`

type Preview = {
  data: RevaluationPreview | undefined
  error: unknown
  isFetching: boolean
  isPlaceholderData: boolean
}

const focus = (id: string) => {
  const el = document.getElementById(id)
  if (!el) return false
  el.focus()
  return true
}

/**
 * What happens on the page after something elsewhere settles (plan §7):
 * - a picked rate the server no longer offers leaves the address, and the page says so;
 * - once Add rate fills a missing currency and the figures read again, focus moves to the next
 *   step (the next missing currency's Add, else Post);
 * - once a run posts, its date goes into the address and, with nothing left to move, focus
 *   moves to **Open Month locking**.
 */
export function useRevaluationFollowUps(o: {
  on: string | null
  search: RevaluationSearch
  preview: Preview
  address: RevaluationAddress
}) {
  const { on, search, preview, address } = o
  const { pick, pin } = address
  // A pick that died: drop it, and say why until the date changes.
  const [gone, setGone] = useState<string | null>(null)
  const dead = deadPick(preview.error)
  const picked = search.gbp ?? search.usd ?? search.eur
  useEffect(() => {
    if (dead === undefined || !picked || on === null) return
    for (const c of dead ? [dead] : (['GBP', 'USD', 'EUR'] as const)) pick(c, undefined)
    setGone(on)
  }, [dead, picked, on, pick])

  // Add rate for a missing currency: the next step once its rate is in.
  const [adding, setAdding] = useState<FxCurrency | null>(null)
  if (search.sheet === 'add' && search.currency && adding !== search.currency) {
    setAdding(search.currency)
  }
  const p = preview.data
  const settled = p !== undefined && !preview.isFetching && !preview.isPlaceholderData
  const stillMissing = p?.rates.filter((r) => !r.chosen).map((r) => r.currency) ?? []
  useEffect(() => {
    if (!adding || search.sheet !== undefined || !settled) return
    if (stillMissing.includes(adding)) return
    setAdding(null)
    const next = stillMissing[0]
    if (!(next && focus(addButtonId(next)))) focus(POST_ID)
  })

  // A run posted: its date in the address; with nothing left, Month locking is next.
  const [posted, setPosted] = useState<RunSummary | null>(null)
  useEffect(() => {
    if (!posted || search.sheet !== undefined) return
    if (search.on !== posted.on) pin(posted.on)
    if (!settled || p?.on !== posted.on) return
    setPosted(null)
    if (p.blocked === 'nothing') focus(LOCKING_LINK_ID)
  })
  return {
    /** The picked rate that was dropped, for this date. */
    pickGone: gone !== null && gone === on,
    onPosted: setPosted,
  }
}
