import { dueDateText, type ReceiptDraft } from '@vento/shared'
import { type Dispatch, type SetStateAction, useState } from 'react'
import { baseKey, baseOf, type FxBase, fxOf, untouched } from './fx-base'
import type { RecordValues } from './record-values'
import { useCbnRate } from './use-cbn-rate'

export type OfferedFx = {
  base: FxBase | null
  /** Said once, politely, when the offer changes. */
  announce: string
  /** "Checking the CBN rate for 10 Dec…" while Record waits for the day's rate. */
  checking: string | null
  /** The day's rate couldn't be asked: "Couldn't check the CBN rate for that day." */
  failed: boolean
}

export const CBN_CHECK_FAILED = "Couldn't check the CBN rate for that day."

/** The last rate used, unless it is dated after the day the money came in. */
const lastBy = (last: ReceiptDraft['lastRate'], on: string) =>
  last && last.date <= on ? last : null

/**
 * What Record receipt offers as the rate, following *Received on*: a new day's CBN rate (or,
 * without one, the last rate used on or before that day) replaces the fields while they still
 * hold the last offer, and says so in a polite live region ("Rate updated to CBN · Mon 4 Jan
 * 2027"). A rate the person typed is never replaced. Nothing offered is dated after the day.
 */
export function useOfferedFx(
  d: ReceiptDraft,
  today: string,
  values: RecordValues,
  setValues: Dispatch<SetStateAction<RecordValues>>,
): OfferedFx {
  const lookup = useCbnRate(d, values.receivedOn, today)
  const [base, setBase] = useState<FxBase | null>(() => baseOf(d.cbnRate, d.lastRate))
  const [announce, setAnnounce] = useState('')
  const on = values.receivedOn
  const next =
    lookup.state === 'ready'
      ? baseOf(lookup.cbn, lastBy(d.lastRate, on))
      : lookup.state === 'failed'
        ? baseOf(null, lastBy(d.lastRate, on))
        : base
  if (values.fx && baseKey(next) !== baseKey(base)) {
    setBase(next)
    if (untouched(values.fx, base)) {
      setValues((v) => (v.fx ? { ...v, fx: fxOf(next, today, v.fx.why) } : v))
      const then = next ? 'The last rate used is filled in.' : 'Enter the rate.'
      setAnnounce(
        next?.kind === 'cbn'
          ? `Rate updated to ${next.label}`
          : lookup.state === 'failed'
            ? `${CBN_CHECK_FAILED} ${then}`
            : `No CBN rate for that day. ${then}`,
      )
    }
  }
  return {
    base,
    announce,
    checking:
      lookup.state === 'checking'
        ? `Checking the CBN rate for ${dueDateText(lookup.day).replace(/ \d{4}$/, '')}…`
        : null,
    failed: lookup.state === 'failed',
  }
}
