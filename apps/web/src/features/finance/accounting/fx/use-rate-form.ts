import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  type AddFxRateInput,
  addFxRateInput,
  type CorrectFxRateInput,
  correctFxRateInput,
  type FxRateRow,
  RATE_IN_FUTURE_MESSAGE,
  rateAddedNotice,
} from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { dataString, errorReason, isNotFound } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { focusFirst, type Issues, problemsOf } from '@/features/sales/form-parts'
import { client } from '@/lib/orpc'
import { refreshFx } from './fx-queries'
import { correctedNotice, existsForAdder, FX_COPY, nowText } from './fx-words'
import { RATE_FIELDS, RATE_FORM_ID, type RateValues, rememberRate } from './rate-values'

/** Why a save didn't go through, and what the sheet offers for it. */
export type RateRefusal =
  /** More than 10% from the last rate: **Add anyway** sends it confirmed. */
  | { kind: 'jump'; message: string }
  /**
   * The same currency, day and source has a live rate: **Correct it** for whoever may; Add
   * stays off until the form changes.
   */
  | { kind: 'exists'; message: string; rateId: string }
  /** Someone used it meanwhile: **Withdraw it**. */
  | { kind: 'used'; message: string }
  /**
   * Someone changed it. Once the list brings their version, `now` says what it is ("Now
   * ₦1,980.00 by Tunde Ola") and Save is the person's own decision again, at that version.
   */
  | { kind: 'stale'; message: string; now?: string }
  /** Withdrawn, or the person can no longer change rates: nothing to do here. */
  | { kind: 'settled'; message: string }
  | { kind: 'error'; message: string }

const SETTLED = new Set(['rate_withdrawn', 'all_entities_required', 'access_changed'])

type Options = {
  /** The rate Correct is for (as the sheet opened with it); null to add. */
  row: FxRateRow | null
  today: string
  /** Accounting edit with every company: may follow "already a rate" to Correct it. */
  canChange: boolean
  onSaved: () => void
}

/**
 * Add rate and Correct rate's saving: checked with the shared schema first (words at each
 * field, focus on the first), then the server, whose refusals keep everything typed.
 */
export function useRateForm({ row, today, canChange, onSaved }: Options) {
  const queryClient = useQueryClient()
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [refusal, setRefusal] = useState<RateRefusal | null>(null)
  const refresh = () => void refreshFx(queryClient)
  const save = useMutation({
    mutationFn: (input: AddFxRateInput | CorrectFxRateInput) => {
      if (!connection.isOnline()) return Promise.reject(new Error(OFFLINE_SAVE_ERROR))
      return 'id' in input
        ? client.accounting.fx.rates.correct(input)
        : client.accounting.fx.rates.add(input)
    },
    onSuccess: (saved) => {
      refresh()
      setRefusal(null)
      if (row) toast.success(correctedNotice(saved))
      else {
        rememberRate(saved)
        toast.success(rateAddedNotice(saved.currency, saved.date))
      }
      onSaved()
    },
    onError: (error) => {
      const reason = errorReason(error)
      const message = apiErrorMessage(error)
      if (reason === 'date_in_future') {
        setProblems({ date: message })
        return focusFirst(RATE_FORM_ID, RATE_FIELDS, { date: message })
      }
      if (reason === 'rate_jump')
        return setRefusal({ kind: 'jump', message: jumpWords(message, row) })
      if (reason === 'rate_exists') {
        const rateId = dataString(error, 'rateId')
        const words = canChange ? message : existsForAdder(message)
        return setRefusal(
          rateId ? { kind: 'exists', message: words, rateId } : { kind: 'settled', message: words },
        )
      }
      if (reason === 'rate_used') return setRefusal({ kind: 'used', message })
      refresh()
      // Removed while Correct was open: nothing left to save.
      if (isNotFound(error))
        return setRefusal({ kind: 'settled', message: FX_COPY.removedMeanwhile })
      if (reason === 'stale') return setRefusal({ kind: 'stale', message })
      setRefusal({ kind: reason && SETTLED.has(reason) ? 'settled' : 'error', message })
    },
  })

  function submit(v: RateValues) {
    if (save.isPending) return
    const confirmJump = refusal?.kind === 'jump'
    const note = v.note.trim()
    const parsed = row
      ? correctFxRateInput.safeParse({
          id: row.id,
          version: row.version,
          rate: v.rate,
          // Absent keeps the note; null clears it.
          note: note || (row.note ? null : undefined),
          confirmJump,
        })
      : addFxRateInput.safeParse({
          currency: v.currency,
          date: v.date,
          rate: v.rate,
          source: v.source,
          ...(note && { note }),
          confirmJump,
        })
    const found = parsed.success ? {} : problemsOf(parsed.error as Issues)
    if (found.rate) found.rate = v.rate.trim() ? found.rate : 'Enter the rate in naira for 1 unit'
    if (!row && !v.date) found.date = 'Pick the day the rate is for'
    else if (!row && v.date > today) found.date = RATE_IN_FUTURE_MESSAGE
    if (!parsed.success || Object.keys(found).length > 0) {
      setProblems(found)
      return focusFirst(RATE_FORM_ID, RATE_FIELDS, found)
    }
    setProblems({})
    save.mutate(parsed.data)
  }

  /** A change to a field: its problem goes, and a refusal about the rate with it. */
  function changed(keys: readonly (keyof RateValues)[]) {
    if (keys.some((k) => problems[k])) {
      setProblems((p) =>
        Object.fromEntries(
          Object.entries(p).filter(([k]) => !keys.includes(k as keyof RateValues)),
        ),
      )
    }
    // A jump or "already a rate" was about what was there: any change asks afresh.
    if (refusal?.kind === 'jump' || refusal?.kind === 'error' || refusal?.kind === 'exists')
      setRefusal(null)
  }

  return {
    problems,
    refusal,
    pending: save.isPending,
    submit,
    changed,
    /** The other person's version has come in: say what it is, and let Save decide again. */
    sawFresh: (live: FxRateRow) =>
      refusal?.kind === 'stale' && setRefusal({ ...refusal, now: nowText(live) }),
    reset: () => {
      setProblems({})
      setRefusal(null)
      save.reset()
    },
  }
}

/** A correction asks to save, not to add. */
const jumpWords = (message: string, row: FxRateRow | null) =>
  row ? message.replace(/Add it anyway\?$/, 'Save it anyway?') : message
