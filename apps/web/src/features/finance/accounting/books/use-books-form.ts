import { useQueryClient } from '@tanstack/react-query'
import type { BooksRow, VatOnCosts } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { booksKey, booksQuery, openingsKey } from './books-queries'
import { BOOKS_COPY } from './books-words'

/** Refusals about the date are said under it; the rest above Save. */
const START_REASONS = new Set(['start_not_month_end', 'start_not_past', 'start_frozen'])

export type BooksValues = { start: string; vat: VatOnCosts; whtSmall: boolean }

const valuesOf = (b: BooksRow): BooksValues => ({
  start: b.ledgerStartOn ?? b.suggestedStartOn,
  vat: b.vatOnCosts,
  whtSmall: b.whtSmallCompany,
})

/**
 * The start date, VAT on costs and (slice 9) Small company for WHT as picked, saved together. A date not yet saved (the pre-fill)
 * counts as a change, so **Save** shows until it is. A refusal keeps what was picked; `stale`
 * reads the settings again and says so.
 */
export function useBooksForm(b: BooksRow) {
  const queryClient = useQueryClient()
  const [values, setValues] = useState(() => valuesOf(b))
  const [pending, setPending] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  // A save in flight: Start opening balances pressed meanwhile waits for it, not a second one.
  const inFlight = useRef<Promise<BooksRow | null> | null>(null)
  const startChanged = b.ledgerStartOn !== values.start
  const vatChanged = b.vatOnCosts !== values.vat
  const whtSmallChanged = b.whtSmallCompany !== values.whtSmall
  // Fixed once sent, and for ever once started (plan §2 invariant 4).
  const startFixed = b.state !== 'not_started'
  const dirty = (startChanged && !startFixed) || vatChanged || whtSmallChanged

  /** `quiet`: no toast, as the page is about to move on (Start opening balances). */
  function save(options: { quiet?: boolean } = {}): Promise<BooksRow | null> {
    if (inFlight.current) return inFlight.current
    const run = send(options.quiet === true).finally(() => {
      inFlight.current = null
    })
    inFlight.current = run
    return run
  }

  async function send(quiet: boolean): Promise<BooksRow | null> {
    if (!dirty) return b
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return null
    }
    setPending(true)
    setError(null)
    setStartError(null)
    try {
      const saved = await client.accounting.books.update({
        entityId: b.entityId,
        version: b.version,
        ...(startChanged && !startFixed && { ledgerStartOn: values.start }),
        ...(vatChanged && { vatOnCosts: values.vat }),
        ...(whtSmallChanged && { whtSmallCompany: values.whtSmall }),
      })
      queryClient.setQueryData(booksQuery(b.entityId).queryKey, saved)
      // The start moves what the worked-out lines count; the cards read the state.
      void queryClient.invalidateQueries({ queryKey: openingsKey() })
      void queryClient.invalidateQueries({ queryKey: booksKey(), exact: false })
      if (!quiet) toast.success(BOOKS_COPY.saved)
      return saved
    } catch (caught) {
      const reason = errorReason(caught)
      if (reason && START_REASONS.has(reason)) setStartError(apiErrorMessage(caught))
      else setError(caught)
      if (reason === 'stale' || reason === 'start_frozen' || reason === 'books_started') {
        void queryClient.invalidateQueries({ queryKey: booksQuery(b.entityId).queryKey })
      }
      return null
    } finally {
      setPending(false)
    }
  }

  return {
    values,
    set: (patch: Partial<BooksValues>) => {
      setValues((v) => ({ ...v, ...patch }))
      if (patch.start !== undefined) setStartError(null)
    },
    dirty,
    startFixed,
    pending,
    startError,
    error,
    save,
  }
}

export type BooksForm = ReturnType<typeof useBooksForm>
